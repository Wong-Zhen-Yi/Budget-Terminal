use crate::backup::create_private_directory;
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use std::{
    collections::BTreeMap,
    fs::File,
    io::{self, Read, Write},
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

const FILE: &str = "articles-v1.json";
const MAX_FILE: u64 = 128 * 1024 * 1024;

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Draft,
    Finished,
}

impl Status {
    pub fn label(self) -> &'static str {
        match self {
            Self::Draft => "Draft",
            Self::Finished => "Finished",
        }
    }
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Fields {
    pub title: String,
    pub topic: String,
    pub content: String,
    pub status: Status,
}

impl Fields {
    pub fn validate(&self) -> std::result::Result<(), &'static str> {
        let title = self.title.trim();
        if title.is_empty() {
            return Err("Enter an article title.");
        }
        if title.encode_utf16().count() > 300 {
            return Err("Article titles must fit within 300 characters.");
        }
        if self.topic.encode_utf16().count() > 500 {
            return Err("Article topics must fit within 500 characters.");
        }
        if self.content.encode_utf16().count() > 1_000_000 {
            return Err("Article content must fit within the editor’s size limit.");
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Article {
    pub id: String,
    #[serde(flatten)]
    pub fields: Fields,
    pub created_at: f64,
    pub updated_at: f64,
    pub revision: u64,
}

impl Article {
    fn valid(&self) -> bool {
        !self.id.is_empty()
            && self.revision > 0
            && self.created_at.is_finite()
            && self.updated_at.is_finite()
            && self.fields.validate().is_ok()
    }
}

#[derive(Debug)]
pub struct Row {
    pub article: Article,
    searchable: String,
    pub excerpt: String,
}

impl Row {
    pub fn matches(&self, query: &str, status: Option<Status>) -> bool {
        status.is_none_or(|status| status == self.article.fields.status)
            && self.searchable.contains(query)
    }
}

#[derive(Debug)]
pub struct Library {
    pub rows: Vec<Row>,
}

impl Library {
    fn new(records: BTreeMap<String, Article>) -> Self {
        let mut rows: Vec<_> = records
            .into_values()
            .map(|article| {
                let fields = &article.fields;
                let searchable = [&fields.title, &fields.topic, &fields.content]
                    .map(|text| text.to_lowercase())
                    .join(" ");
                let mut excerpt: String = fields
                    .content
                    .split_whitespace()
                    .flat_map(|word| word.chars().chain(std::iter::once(' ')))
                    .take(106)
                    .collect();
                if excerpt.chars().count() == 106 {
                    excerpt.pop();
                    excerpt.push('…');
                }
                Row {
                    article,
                    searchable,
                    excerpt,
                }
            })
            .collect();
        rows.sort_by(|a, b| {
            b.article
                .updated_at
                .total_cmp(&a.article.updated_at)
                .then_with(|| a.article.id.cmp(&b.article.id))
        });
        Self { rows }
    }

    pub fn article(&self, id: &str) -> Option<&Article> {
        self.rows
            .iter()
            .find(|row| row.article.id == id)
            .map(|row| &row.article)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    Archive,
    Native,
    Conflict,
    Save,
    Invalid(&'static str),
}

impl Error {
    pub fn message(self) -> &'static str {
        match self {
            Self::Archive => "The archived articles could not be read.",
            Self::Native => "The native article library could not be opened.",
            Self::Conflict => "The saved article changed. Reopen the library before editing again.",
            Self::Save => "Article changes could not be saved.",
            Self::Invalid(message) => message,
        }
    }
}

type Result<T> = std::result::Result<T, Error>;

#[derive(Deserialize, Serialize)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
enum Edit {
    Saved {
        base_revision: Option<u64>,
        article: Article,
    },
    Removed {
        base_revision: u64,
    },
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Document {
    version: u32,
    edits: BTreeMap<String, Edit>,
}

impl Document {
    fn open(directory: &Path) -> Result<Self> {
        let file = match File::open(directory.join(FILE)) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                return Ok(Self {
                    version: 1,
                    edits: BTreeMap::new(),
                });
            }
            Err(_) => return Err(Error::Native),
        };
        let mut bytes = Vec::new();
        file.take(MAX_FILE + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| Error::Native)?;
        if bytes.len() as u64 > MAX_FILE {
            return Err(Error::Native);
        }
        let state: Self = serde_json::from_slice(&bytes).map_err(|_| Error::Native)?;
        if state.version != 1 {
            return Err(Error::Native);
        }
        for (id, edit) in &state.edits {
            match edit {
                Edit::Saved {
                    base_revision,
                    article,
                } if !article.valid()
                    || article.id != *id
                    || base_revision.is_some_and(|base| base == 0 || base >= article.revision) =>
                {
                    return Err(Error::Native);
                }
                Edit::Removed { base_revision } if id.is_empty() || *base_revision == 0 => {
                    return Err(Error::Native);
                }
                _ => {}
            }
        }
        Ok(state)
    }

    fn save(&self, directory: &Path) -> Result<()> {
        let write = || -> io::Result<()> {
            create_private_directory(directory)?;
            let mut staged = tempfile::NamedTempFile::new_in(directory)?;
            serde_json::to_writer(&mut staged, self)?;
            staged.write_all(b"\n")?;
            if staged.as_file().metadata()?.len() > MAX_FILE {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Article library exceeds its size limit.",
                ));
            }
            staged.as_file().sync_all()?;
            staged.persist(directory.join(FILE))?;
            #[cfg(unix)]
            File::open(directory)?.sync_all()?;
            Ok(())
        };
        write().map_err(|_| Error::Save)
    }
}

fn merge(archive: &[Box<RawValue>], native: &Document) -> Result<BTreeMap<String, Article>> {
    let mut result = BTreeMap::new();
    for record in archive {
        let article: Article = serde_json::from_str(record.get()).map_err(|_| Error::Archive)?;
        if !article.valid() || result.insert(article.id.clone(), article).is_some() {
            return Err(Error::Archive);
        }
    }
    for (id, edit) in &native.edits {
        let archived = result.get(id);
        match edit {
            Edit::Saved {
                base_revision,
                article,
            } => {
                if archived.is_some_and(|old| Some(old.revision) != *base_revision) {
                    return Err(Error::Conflict);
                }
                result.insert(id.clone(), article.clone());
            }
            Edit::Removed { base_revision } => {
                if archived.is_some_and(|old| old.revision != *base_revision) {
                    return Err(Error::Conflict);
                }
                result.remove(id);
            }
        }
    }
    Ok(result)
}

pub fn load(directory: &Path, archive: &[Box<RawValue>]) -> Result<Library> {
    let native = Document::open(directory)?;
    merge(archive, &native).map(Library::new)
}

pub enum Mutation {
    Save {
        original: Option<(String, u64)>,
        fields: Fields,
    },
    Remove {
        id: String,
        revision: u64,
    },
}

pub fn mutate(
    directory: &Path,
    archive: &[Box<RawValue>],
    action: Mutation,
) -> Result<(Library, Option<String>)> {
    let mut native = Document::open(directory)?;
    let mut records = merge(archive, &native)?;
    let selected = match action {
        Mutation::Save {
            original,
            mut fields,
        } => {
            fields.validate().map_err(Error::Invalid)?;
            fields.title = fields.title.trim().into();
            let time = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default();
            let stamp = time.as_millis() as f64;
            let (id, created_at, updated_at, revision, base_revision) =
                if let Some((id, revision)) = original {
                    let current = current(&records, &id, revision)?;
                    let edited = revision.checked_add(1).ok_or(Error::Conflict)?;
                    let base_revision = base_revision(&native, current);
                    (
                        id,
                        current.created_at,
                        current.updated_at.max(stamp),
                        edited,
                        base_revision,
                    )
                } else {
                    let id = std::iter::repeat_with(|| uuid::Uuid::new_v4().to_string())
                        .find(|id| !records.contains_key(id) && !native.edits.contains_key(id))
                        .expect("UUID iterator is infinite");
                    (id, stamp, stamp, 1, None)
                };
            let article = Article {
                id: id.clone(),
                fields,
                created_at,
                updated_at,
                revision,
            };
            records.insert(id.clone(), article.clone());
            native.edits.insert(
                id.clone(),
                Edit::Saved {
                    base_revision,
                    article,
                },
            );
            Some(id)
        }
        Mutation::Remove { id, revision } => {
            let current = current(&records, &id, revision)?;
            if let Some(base_revision) = base_revision(&native, current) {
                native
                    .edits
                    .insert(id.clone(), Edit::Removed { base_revision });
            } else {
                native.edits.remove(&id);
            }
            records.remove(&id);
            None
        }
    };
    native.save(directory)?;
    Ok((Library::new(records), selected))
}

fn current<'a>(
    articles: &'a BTreeMap<String, Article>,
    id: &str,
    revision: u64,
) -> Result<&'a Article> {
    articles
        .get(id)
        .filter(|article| article.revision == revision)
        .ok_or(Error::Conflict)
}

fn base_revision(native: &Document, article: &Article) -> Option<u64> {
    match native.edits.get(&article.id) {
        Some(Edit::Saved { base_revision, .. }) => *base_revision,
        _ => Some(article.revision),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Vec<Box<RawValue>> {
        vec![
            RawValue::from_string(
                r#"{"id":"archive","title":"Before","topic":"Investing","content":"Prior notes.\r\n","status":"draft","createdAt":1.2500,"updatedAt":3,"revision":2,"unknown":{"precise":9007199254740993}}"#.into(),
            ).unwrap()
        ]
    }

    fn fields(title: &str) -> Fields {
        Fields {
            title: title.into(),
            topic: "Accounting".into(),
            content: "A fresh note.\r\n".into(),
            status: Status::Finished,
        }
    }

    #[test]
    fn edits_and_deletions_reopen_without_modifying_archive_records() {
        let profile = tempfile::tempdir().unwrap();
        let archive = fixture();
        let original_bytes = archive[0].get().to_owned();
        let library = load(profile.path(), &archive).unwrap();
        assert_eq!(library.rows[0].article.fields.title, "Before");
        let action = Mutation::Save {
            original: Some(("archive".into(), 2)),
            fields: fields(" After "),
        };
        mutate(profile.path(), &archive, action).unwrap();
        let reopened = load(profile.path(), &archive).unwrap();
        let edited = &reopened.rows[0].article;
        assert_eq!(edited.fields.title, "After");
        assert_eq!(edited.fields.content, "A fresh note.\r\n");
        assert_eq!(edited.fields.topic, "Accounting");
        assert_eq!(edited.fields.status, Status::Finished);
        assert_eq!(edited.created_at, 1.25);
        assert_eq!(edited.revision, 3);
        assert!(reopened.rows[0].matches("fresh note", Some(Status::Finished)));
        assert!(!reopened.rows[0].matches("fresh note", Some(Status::Draft)));
        let stale = mutate(
            profile.path(),
            &archive,
            Mutation::Remove {
                id: "archive".into(),
                revision: 2,
            },
        );
        assert_eq!(stale.unwrap_err(), Error::Conflict);
        mutate(
            profile.path(),
            &archive,
            Mutation::Remove {
                id: "archive".into(),
                revision: 3,
            },
        )
        .unwrap();
        assert!(load(profile.path(), &archive).unwrap().rows.is_empty());
        assert_eq!(archive[0].get(), original_bytes);
    }

    #[test]
    fn native_articles_and_an_archive_imported_later_coexist() {
        let profile = tempfile::tempdir().unwrap();
        let (_, id) = mutate(
            profile.path(),
            &[],
            Mutation::Save {
                original: None,
                fields: fields("Created locally"),
            },
        )
        .unwrap();
        let id = id.unwrap();
        let archive = fixture();
        let library = load(profile.path(), &archive).unwrap();
        assert_eq!(library.rows.len(), 2);
        assert_eq!(
            library.article(&id).unwrap().fields.title,
            "Created locally"
        );
        mutate(
            profile.path(),
            &archive,
            Mutation::Remove { id, revision: 1 },
        )
        .unwrap();
        assert_eq!(load(profile.path(), &archive).unwrap().rows.len(), 1);
    }

    #[test]
    fn incompatible_documents_and_malformed_archives_are_preserved() {
        let profile = tempfile::tempdir().unwrap();
        let file = profile.path().join(FILE);
        for corrupt in ["{", r#"{"version":2,"edits":{}}"#] {
            std::fs::write(&file, corrupt).unwrap();
            let saved = mutate(
                profile.path(),
                &fixture(),
                Mutation::Save {
                    original: None,
                    fields: fields("New"),
                },
            );
            assert_eq!(saved.unwrap_err(), Error::Native);
            assert_eq!(std::fs::read_to_string(&file).unwrap(), corrupt);
        }
        std::fs::remove_file(&file).unwrap();
        let archive = [RawValue::from_string("{}".into()).unwrap()];
        assert_eq!(load(profile.path(), &archive).unwrap_err(), Error::Archive);
        assert!(!file.exists());
    }
}
