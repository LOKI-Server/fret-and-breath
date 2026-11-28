use loki_sdk::{Database, Error, Method, Request, Response, Result, Router, params};
use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_BODY: usize = 96 * 1024;
const MAX_SONGS: u32 = 300;
const MAX_PARTS: usize = 12;
const MAX_PIECES: usize = 24;
const COLUMNS: &str = "id,name,part_count,piece_count,revision,updated";

#[derive(askama::Template)]
#[template(path = "home.html")]
struct Home<'a> {
    username: &'a str,
    csrf: &'a str,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Piece {
    name: String,
    instrument: String,
    tuning: String,
    notation: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Part {
    name: String,
    pieces: Vec<Piece>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Song {
    name: String,
    parts: Vec<Part>,
    revision: Option<i64>,
}

fn named(name: &mut String, limit: usize) -> bool {
    *name = name.trim().to_owned();
    !name.is_empty() && name.chars().count() <= limit
}

impl Song {
    fn validate(&mut self) -> Result<()> {
        if !named(&mut self.name, 100) {
            return Err(Error::bad("Give the song a name of up to 100 characters."));
        }
        if self.parts.len() > MAX_PARTS {
            return Err(Error::bad("A song can have up to 12 parts."));
        }
        let mut total = 0;
        for part in &mut self.parts {
            if !named(&mut part.name, 60) || part.pieces.len() > MAX_PIECES {
                return Err(Error::bad(
                    "Give each part a name of up to 60 characters and at most 24 pieces.",
                ));
            }
            for piece in &mut part.pieces {
                piece.validate()?;
                total += piece.notation.len();
            }
        }
        if total > 64 * 1024 {
            return Err(Error::bad("Keep the song's notation under 64 KiB."));
        }
        Ok(())
    }

    fn piece_count(&self) -> usize {
        self.parts.iter().map(|part| part.pieces.len()).sum()
    }
}

impl Piece {
    fn validate(&mut self) -> Result<()> {
        if !named(&mut self.name, 60) || self.notation.len() > 8 * 1024 {
            return Err(Error::bad(
                "Give each piece a name of up to 60 characters and at most 8 KiB of notation.",
            ));
        }
        let pitches: Vec<_> = self.tuning.split_whitespace().collect();
        let count = match self.instrument.as_str() {
            "guitar" => 6,
            "ocarina" => 1,
            _ => return Err(Error::bad("Choose guitar or ocarina for each piece.")),
        };
        if pitches.len() != count || !pitches.iter().all(|pitch| valid_pitch(pitch)) {
            return Err(Error::bad(if count == 6 {
                "Enter six guitar pitches from the lowest to highest string, such as E2 A2 D3 G3 B3 E4."
            } else {
                "Choose the ocarina's sounding tonic, such as C5."
            }));
        }
        self.tuning = pitches.join(" ");
        Ok(())
    }
}

fn valid_pitch(pitch: &str) -> bool {
    match pitch.as_bytes() {
        [b'A'..=b'G' | b'a'..=b'g', b'0'..=b'8'] => true,
        [b'A'..=b'G' | b'a'..=b'g', b'#' | b'b', b'0'..=b'8'] => true,
        _ => false,
    }
}

fn health(_: Request) -> Result<Response> {
    // 0.2.0 replaced the practice arrangements with songs and started fresh.
    Database.execute("DROP TABLE IF EXISTS arrangements", params![])?;
    Database.execute(include_str!("schema.sql"), params![])?;
    Database.execute(
        "CREATE INDEX IF NOT EXISTS songs_account ON songs(account,updated DESC)",
        params![],
    )?;
    Ok(Response::text("ready"))
}

fn home(request: Request) -> Result<Response> {
    let context = request.context();
    let Some(user) = &context.user else {
        return Response::redirect("/_loki/start?next=%2F");
    };
    Response::render(Home { username: &user.username, csrf: context.csrf_token() })?
        .header("content-security-policy", "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")?
        .header("referrer-policy", "no-referrer")
}

fn list(request: Request) -> Result<Response> {
    let user = request.context().require_user()?;
    let rows = Database.query(
        &format!("SELECT {COLUMNS} FROM songs WHERE account=? ORDER BY updated DESC,rowid DESC LIMIT {MAX_SONGS}"),
        params![user.id],
    )?;
    Response::json(&rows.rows)
}

fn read(id: &str, account: &str) -> Result<serde_json::Value> {
    let mut row: serde_json::Value = Database
        .fetch_optional(
            &format!("SELECT {COLUMNS},parts FROM songs WHERE account=? AND id=?"),
            params![account, id],
        )?
        .ok_or_else(|| Error::not_found("Song not found."))?;
    let parts = row["parts"]
        .as_str()
        .ok_or_else(|| Error::internal("Part data is missing."))?;
    row["parts"] = serde_json::from_str(parts)?;
    Ok(row)
}

fn get(request: Request) -> Result<Response> {
    let user = request.context().require_user()?;
    Response::json(&read(request.param("id")?, &user.id)?)
}

fn save(mut request: Request, existing: bool) -> Result<Response> {
    let account = request.context().require_user()?.id.clone();
    let id = if existing {
        request.param("id")?.to_owned()
    } else {
        loki_sdk::random_id()
    };
    let mut song: Song = request.json(MAX_BODY)?;
    song.validate()?;
    let parts = serde_json::to_string(&song.parts)?;
    let pieces = song.piece_count();
    let updated = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;
    if existing {
        let revision = song
            .revision
            .ok_or_else(|| Error::bad("Reload the song before editing it."))?;
        let changed = Database.execute(
            "UPDATE songs SET name=?,parts=?,part_count=?,piece_count=?,updated=?,revision=revision+1 WHERE id=? AND account=? AND revision=?",
            params![song.name, parts, song.parts.len(), pieces, updated, id, account, revision],
        )?;
        check_change(changed, &id, &account)?;
    } else {
        let changed = Database.execute(
            "INSERT INTO songs(id,account,name,parts,part_count,piece_count,updated) SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM songs WHERE account=?) < ?",
            params![id, account, song.name, parts, song.parts.len(), pieces, updated, account, MAX_SONGS],
        )?;
        if changed == 0 {
            return Err(Error::new(413, "You can keep up to 300 songs."));
        }
    }
    Ok(Response::json(&read(&id, &account)?)?.with_status(if existing { 200 } else { 201 }))
}

fn check_change(changed: u64, id: &str, account: &str) -> Result<()> {
    if changed == 0 {
        read(id, account)?;
        return Err(Error::new(
            409,
            "This song changed in another tab. Reopen it to see the latest version.",
        ));
    }
    Ok(())
}

#[derive(Deserialize)]
struct Deletion {
    revision: i64,
}

fn delete(mut request: Request) -> Result<Response> {
    let account = request.context().require_user()?.id.clone();
    let id = request.param("id")?.to_owned();
    let body: Deletion = request.json(1024)?;
    let changed = Database.execute(
        "DELETE FROM songs WHERE id=? AND account=? AND revision=?",
        params![id, account, body.revision],
    )?;
    check_change(changed, &id, &account)?;
    Ok(Response::empty(204))
}

fn css(_: Request) -> Result<Response> {
    Response::text(include_str!("../static/style.css"))
        .header("content-type", "text/css; charset=utf-8")
}
fn script(_: Request) -> Result<Response> {
    Response::text(include_str!("../static/app.mjs"))
        .header("content-type", "text/javascript; charset=utf-8")
}
fn notation(_: Request) -> Result<Response> {
    Response::text(include_str!("../static/notation.mjs"))
        .header("content-type", "text/javascript; charset=utf-8")
}
fn font(request: Request) -> Result<Response> {
    let name = request.param("name")?;
    match name {
        "bricolage-grotesque.woff2"
        | "instrument-sans.woff2"
        | "bricolage-grotesque-OFL.txt"
        | "instrument-sans-OFL.txt" => loki_sdk::asset(&format!("static/fonts/{name}")),
        _ => Err(Error::not_found("Font asset not found.")),
    }
}

fn handle(request: Request) -> Result<Response> {
    Router::new()
        .get("/health", health)
        .get("/", home)
        .get("/static/style.css", css)
        .get("/static/app.mjs", script)
        .get("/static/notation.mjs", notation)
        .get("/static/fonts/{name}", font)
        .get("/api/songs", list)
        .post("/api/songs", |request| save(request, false))
        .get("/api/songs/{id}", get)
        .route(Method::Put, "/api/songs/{id}", |request| {
            save(request, true)
        })
        .route(Method::Delete, "/api/songs/{id}", delete)
        .handle(request)
}

loki_sdk::export!(handle);

#[cfg(test)]
mod tests {
    use super::*;

    fn piece(instrument: &str, tuning: &str) -> Piece {
        Piece {
            name: " Intro riff ".into(),
            instrument: instrument.into(),
            tuning: tuning.into(),
            notation: String::new(),
        }
    }

    fn song(parts: Vec<Part>) -> Song {
        Song {
            name: " River song ".into(),
            parts,
            revision: None,
        }
    }

    #[test]
    fn accepts_parts_with_guitar_and_ocarina_pieces() {
        let mut song = song(vec![
            Part {
                name: "Ocarina version".into(),
                pieces: vec![piece("ocarina", "C5")],
            },
            Part {
                name: "Full".into(),
                pieces: vec![
                    piece("guitar", " D2 A2  D3 G3 B3 E4 "),
                    piece("ocarina", "G4"),
                ],
            },
            Part {
                name: "Empty for now".into(),
                pieces: vec![],
            },
        ]);
        song.validate().unwrap();
        assert_eq!(song.name, "River song");
        assert_eq!(song.parts[1].pieces[0].name, "Intro riff");
        assert_eq!(song.parts[1].pieces[0].tuning, "D2 A2 D3 G3 B3 E4");
        assert_eq!(song.piece_count(), 3);
    }

    #[test]
    fn rejects_bad_names_instruments_and_tunings() {
        assert!(song(vec![]).validate().is_ok());
        let mut nameless = song(vec![]);
        nameless.name = "  ".into();
        assert!(nameless.validate().is_err());
        let part = |pieces| {
            vec![Part {
                name: "Main".into(),
                pieces,
            }]
        };
        assert!(song(part(vec![piece("piano", "C5")])).validate().is_err());
        assert!(
            song(part(vec![piece("guitar", "E2 A2")]))
                .validate()
                .is_err()
        );
        assert!(song(part(vec![piece("ocarina", "H5")])).validate().is_err());
        let too_many = (0..=MAX_PARTS).map(|_| Part {
            name: "x".into(),
            pieces: vec![],
        });
        assert!(song(too_many.collect()).validate().is_err());
    }
}
