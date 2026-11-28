use crate::ui::{
    ACCENT, BORDER, MUTED, RAISED, SURFACE, TEXT, WARN, button, heading, label, muted, panel,
};
use budget_terminal_gpui::articles_store::{
    self, Article, Error, Fields, Library, Mutation, Row, Status,
};
use gpui::{
    AnyElement, ClipboardItem, Context, Div, Entity, Focusable, FontWeight, Render, Role,
    ScrollHandle, SharedString, Stateful, Subscription, Window, div, point, prelude::*, px, rgb,
};
use gpui_ce_elements::editable_text::{
    EditableTextState, StringStorage, TextChanged, text_area, text_input,
};
use serde_json::value::RawValue;
use std::{path::PathBuf, sync::Arc};

struct Editor {
    original: Option<(String, u64)>,
    title: Entity<EditableTextState>,
    topic: Entity<EditableTextState>,
    content: Entity<EditableTextState>,
    status: Status,
    validation: Option<&'static str>,
}

impl Editor {
    fn new(article: Option<&Article>, cx: &mut Context<ArticlesPage>) -> Self {
        let fields = article.map(|article| &article.fields);
        Self {
            original: article.map(|article| (article.id.clone(), article.revision)),
            title: input(fields.map_or("", |fields| fields.title.as_str()), cx),
            topic: input(fields.map_or("", |fields| fields.topic.as_str()), cx),
            content: input(fields.map_or("", |fields| fields.content.as_str()), cx),
            status: fields.map_or(Status::Draft, |fields| fields.status),
            validation: None,
        }
    }

    fn fields(&self, cx: &Context<ArticlesPage>) -> Fields {
        Fields {
            title: self.title.read(cx).as_str().to_owned(),
            topic: self.topic.read(cx).as_str().to_owned(),
            content: self.content.read(cx).as_str().to_owned(),
            status: self.status,
        }
    }
}

fn input(value: &str, cx: &mut Context<ArticlesPage>) -> Entity<EditableTextState> {
    cx.new(|cx| {
        let mut state = EditableTextState::new(StringStorage::default(), cx);
        state.emplace(value, cx);
        state
    })
}

pub struct ArticlesPage {
    directory: PathBuf,
    archive: Arc<[Box<RawValue>]>,
    library: Option<Library>,
    selected: Option<String>,
    reader: Vec<ReaderBlock>,
    search: Entity<EditableTextState>,
    _search_subscription: Subscription,
    filter: Option<Status>,
    list_scroll: ScrollHandle,
    reader_scroll: ScrollHandle,
    editor: Option<Editor>,
    confirming_delete: bool,
    clipboard_copied: bool,
    busy: bool,
    pending_load: bool,
    load_failed: bool,
    error: Option<Error>,
}

impl ArticlesPage {
    pub fn new(directory: PathBuf, cx: &mut Context<Self>) -> Self {
        let search = input("", cx);
        let subscription = cx.subscribe(&search, |this, _, _: &TextChanged, cx| {
            this.reset_list_scroll();
            cx.notify();
        });
        Self {
            directory,
            archive: Arc::from([]),
            library: None,
            selected: None,
            reader: Vec::new(),
            search,
            _search_subscription: subscription,
            filter: None,
            list_scroll: ScrollHandle::new(),
            reader_scroll: ScrollHandle::new(),
            editor: None,
            confirming_delete: false,
            clipboard_copied: false,
            busy: false,
            pending_load: false,
            load_failed: false,
            error: None,
        }
    }

    pub fn load(&mut self, archive: Vec<Box<RawValue>>, cx: &mut Context<Self>) {
        self.archive = archive.into();
        if self.busy {
            self.pending_load = true;
        } else {
            self.reload(cx);
        }
    }

    pub fn diagnostic(&self) -> Option<&str> {
        self.error.map(Error::message)
    }

    fn reload(&mut self, cx: &mut Context<Self>) {
        self.pending_load = false;
        self.busy = true;
        let archive = self.archive.clone();
        let directory = self.directory.clone();
        let load = cx.background_spawn(async move { articles_store::load(&directory, &archive) });
        cx.spawn(async move |this, cx| {
            let result = load.await;
            this.update(cx, |this, cx| {
                this.busy = false;
                this.load_failed = result.is_err();
                match result {
                    Ok(library) => this.install(library, this.selected.clone()),
                    Err(error) => this.error = Some(error),
                }
                if this.pending_load {
                    this.reload(cx);
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
        cx.notify();
    }

    fn reset_list_scroll(&self) {
        self.list_scroll.set_offset(point(px(0.), px(0.)));
    }

    fn install(&mut self, library: Library, select: Option<String>) {
        let selected = select
            .filter(|id| library.article(id).is_some())
            .or_else(|| library.rows.first().map(|row| row.article.id.clone()));
        self.library = Some(library);
        self.error = None;
        self.open(selected);
    }

    fn open(&mut self, id: Option<String>) {
        self.selected = id;
        self.reader = self.article().map_or_else(Vec::new, |article| {
            reader_blocks(&article.fields.content, &article.fields.title)
        });
        self.confirming_delete = false;
        self.clipboard_copied = false;
        self.reader_scroll.set_offset(point(px(0.), px(0.)));
    }

    fn article(&self) -> Option<&Article> {
        self.library.as_ref()?.article(self.selected.as_deref()?)
    }

    fn can_write(&self) -> bool {
        self.library.is_some() && !self.busy && !self.load_failed
    }

    fn edit(&mut self, new_article: bool, window: &mut Window, cx: &mut Context<Self>) {
        if !self.can_write() || self.editor.is_some() || (!new_article && self.article().is_none())
        {
            return;
        }
        let editor = Editor::new(if new_article { None } else { self.article() }, cx);
        editor.title.read(cx).focus_handle(cx).focus(window, cx);
        self.confirming_delete = false;
        self.clipboard_copied = false;
        self.editor = Some(editor);
        cx.notify();
    }

    fn save(&mut self, cx: &mut Context<Self>) {
        if !self.can_write() {
            return;
        }
        let Some(editor) = &mut self.editor else {
            return;
        };
        let fields = editor.fields(cx);
        editor.validation = fields.validate().err();
        if editor.validation.is_some() {
            cx.notify();
            return;
        }
        let action = Mutation::Save {
            original: editor.original.clone(),
            fields,
        };
        self.mutate(action, cx);
    }

    fn remove(&mut self, cx: &mut Context<Self>) {
        if !self.can_write() || !self.confirming_delete {
            return;
        }
        let Some(article) = self.article() else {
            return;
        };
        let action = Mutation::Remove {
            id: article.id.clone(),
            revision: article.revision,
        };
        self.mutate(action, cx);
    }

    fn mutate(&mut self, action: Mutation, cx: &mut Context<Self>) {
        self.busy = true;
        let archive = self.archive.clone();
        let directory = self.directory.clone();
        let save = cx
            .background_spawn(async move { articles_store::mutate(&directory, &archive, action) });
        cx.spawn(async move |this, cx| {
            let result = save.await;
            this.update(cx, |this, cx| {
                this.busy = false;
                match result {
                    Ok((library, selected)) => {
                        this.editor = None;
                        this.install(library, selected);
                    }
                    Err(error) => {
                        this.error = Some(error);
                        match &mut this.editor {
                            Some(editor) => editor.validation = Some(error.message()),
                            None => this.confirming_delete = false,
                        }
                    }
                }
                if this.pending_load {
                    this.reload(cx);
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
        cx.notify();
    }

    fn library_view(&self, cx: &mut Context<Self>) -> Stateful<Div> {
        let search = self.search.read(cx).as_str().trim().to_lowercase();
        let rows = self
            .library
            .as_ref()
            .map_or(&[][..], |library| &library.rows);
        let visible: Vec<_> = rows
            .iter()
            .filter(|row| row.matches(&search, self.filter))
            .collect();
        let allow_navigation = self.editor.is_none() && !self.busy;
        panel()
            .w(px(265.))
            .min_h_0()
            .flex_none()
            .overflow_hidden()
            .id("article-library")
            .role(Role::Region)
            .aria_label("Article library")
            .child(
                div()
                    .px_3()
                    .pt_3()
                    .pb_2()
                    .flex()
                    .flex_col()
                    .gap_2()
                    .child(
                        text_input("articles-search")
                            .state(self.search.downgrade())
                            .aria_label("Search articles")
                            .placeholder("Search articles")
                            .caret_color(gpui::rgb_to_hsla(rgb(TEXT)))
                            .min_h_auto()
                            .max_h_auto()
                            .px_3()
                            .py_2()
                            .whitespace_nowrap()
                            .border_1()
                            .border_color(rgb(BORDER))
                            .focus(|style| style.border_color(rgb(ACCENT)))
                            .bg(rgb(RAISED)),
                    )
                    .child(
                        div().flex().gap_1().children(
                            [
                                (None, "All"),
                                (Some(Status::Draft), "Drafts"),
                                (Some(Status::Finished), "Finished"),
                            ]
                            .into_iter()
                            .map(|(filter, title)| {
                                button(title, title, self.filter == filter).on_click(cx.listener(
                                    move |this, _, _, cx| {
                                        this.filter = filter;
                                        this.reset_list_scroll();
                                        cx.notify();
                                    },
                                ))
                            }),
                        ),
                    ),
            )
            .child(
                div()
                    .id("articles-library-scroll")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .track_scroll(&self.list_scroll)
                    .px_3()
                    .pb_3()
                    .flex()
                    .flex_col()
                    .gap_2()
                    .children(
                        visible
                            .iter()
                            .map(|row| self.article_row(row, allow_navigation, cx)),
                    )
                    .when(visible.is_empty() && self.library.is_some(), |list| {
                        let note = if rows.is_empty() {
                            "Your library is empty."
                        } else {
                            "No matching articles."
                        };
                        list.child(muted(note).p_3())
                    }),
            )
            .child(
                div()
                    .px_3()
                    .py_2()
                    .border_t_1()
                    .border_color(rgb(BORDER))
                    .child(muted(format!("{} articles", visible.len())).text_xs()),
            )
    }

    fn article_row(&self, row: &Row, enabled: bool, cx: &mut Context<Self>) -> Stateful<Div> {
        let article = &row.article;
        let selected = self.selected.as_deref() == Some(&article.id);
        let id = article.id.clone();
        div()
            .id(SharedString::from(format!("article-{}", article.id)))
            .tab_stop(enabled)
            .role(Role::Button)
            .aria_disabled(!enabled)
            .aria_selected(selected)
            .w_full()
            .px_3()
            .py_2()
            .text_left()
            .flex()
            .flex_col()
            .gap_1()
            .bg(rgb(RAISED))
            .border_1()
            .border_color(rgb(if selected { ACCENT } else { BORDER }))
            .hover(|style| style.border_color(rgb(ACCENT)))
            .focus(|style| style.border_color(rgb(ACCENT)))
            .child(label(article.fields.title.clone()).line_clamp(2))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_2()
                    .child(status_label(article.fields.status))
                    .when(!article.fields.topic.is_empty(), |row| {
                        row.child(muted(article.fields.topic.clone()).text_xs().truncate())
                    }),
            )
            .when(!row.excerpt.is_empty(), |item| {
                item.child(muted(row.excerpt.clone()).text_xs().line_clamp(2))
            })
            .on_click(cx.listener(move |this, _, _, cx| {
                if this.editor.is_none() && !this.busy {
                    this.open(Some(id.clone()));
                    cx.notify();
                }
            }))
    }

    fn reader_view(&self, article: &Article, cx: &mut Context<Self>) -> Div {
        let fields = &article.fields;
        let edit_enabled = self.can_write();
        panel()
            .flex_1()
            .min_w_0()
            .min_h_0()
            .overflow_hidden()
            .child(
                div()
                    .px_5()
                    .py_3()
                    .border_b_1()
                    .border_color(rgb(BORDER))
                    .flex()
                    .items_center()
                    .gap_2()
                    .flex_wrap()
                    .child(status_label(fields.status).mr_auto())
                    .child(
                        button(
                            "article-copy",
                            if self.clipboard_copied {
                                "Copied"
                            } else {
                                "Copy text"
                            },
                            false,
                        )
                        .on_click(cx.listener(|this, _, _, cx| {
                            if let Some(article) = this.article() {
                                cx.write_to_clipboard(ClipboardItem::new_string(
                                    article.fields.content.clone(),
                                ));
                                this.clipboard_copied = true;
                                cx.notify();
                            }
                        })),
                    )
                    .child(
                        button("article-edit", "Edit", false)
                            .aria_disabled(!edit_enabled)
                            .when(!edit_enabled, |button| button.opacity(0.5))
                            .on_click(
                                cx.listener(|this, _, window, cx| this.edit(false, window, cx)),
                            ),
                    )
                    .child(
                        button("article-delete", "Delete", false)
                            .aria_disabled(!edit_enabled)
                            .when(!edit_enabled, |button| button.opacity(0.5))
                            .on_click(cx.listener(|this, _, _, cx| {
                                if this.can_write() {
                                    this.confirming_delete = !this.confirming_delete;
                                    cx.notify();
                                }
                            })),
                    ),
            )
            .when(self.confirming_delete, |reader| {
                reader.child(
                    div()
                        .px_5()
                        .py_2()
                        .border_b_1()
                        .border_color(rgb(BORDER))
                        .flex()
                        .items_center()
                        .gap_2()
                        .child(
                            div()
                                .text_color(rgb(WARN))
                                .mr_auto()
                                .child("Delete this article from your native library?"),
                        )
                        .child(
                            button("article-keep", "Keep article", false).on_click(cx.listener(
                                |this, _, _, cx| {
                                    if !this.busy {
                                        this.confirming_delete = false;
                                        cx.notify();
                                    }
                                },
                            )),
                        )
                        .child(
                            button("article-confirm-delete", "Delete article", false).on_click(
                                cx.listener(|this, _, _, cx| {
                                    this.remove(cx);
                                }),
                            ),
                        ),
                )
            })
            .child(
                div()
                    .id("article-reader-scroll")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .track_scroll(&self.reader_scroll)
                    .flex()
                    .justify_center()
                    .child(
                        div()
                            .w_full()
                            .max_w(px(710.))
                            .px_7()
                            .py_5()
                            .flex()
                            .flex_col()
                            .gap_4()
                            .when(!fields.topic.is_empty(), |body| {
                                body.child(muted(fields.topic.clone()))
                            })
                            .child(heading(fields.title.clone()).text_3xl())
                            .children(self.reader.iter().map(render_block))
                            .when(self.reader.is_empty(), |reader| {
                                reader.child(muted("This article has no text."))
                            }),
                    ),
            )
    }

    fn editor_view(&self, editor: &Editor, cx: &mut Context<Self>) -> Div {
        let allow_write = self.can_write();
        let single_line = |id, name, state: &Entity<EditableTextState>| {
            div().flex().flex_col().gap_1().child(label(name)).child(
                text_input(id)
                    .state(state.downgrade())
                    .aria_label(name)
                    .accepts_input(!self.busy)
                    .caret_color(gpui::rgb_to_hsla(rgb(TEXT)))
                    .min_h_auto()
                    .max_h_auto()
                    .whitespace_nowrap()
                    .px_3()
                    .py_2()
                    .bg(rgb(RAISED))
                    .border_1()
                    .border_color(rgb(BORDER))
                    .focus(|style| style.border_color(rgb(ACCENT))),
            )
        };
        panel()
            .flex_1()
            .min_w_0()
            .min_h_0()
            .overflow_hidden()
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_2()
                    .px_5()
                    .py_3()
                    .border_b_1()
                    .border_color(rgb(BORDER))
                    .child(
                        label(if editor.original.is_some() {
                            "Edit article"
                        } else {
                            "New article"
                        })
                        .mr_auto(),
                    )
                    .child(
                        button("article-cancel", "Cancel", false)
                            .aria_disabled(self.busy)
                            .when(self.busy, |button| button.opacity(0.5))
                            .on_click(cx.listener(|this, _, _, cx| {
                                if !this.busy {
                                    this.editor = None;
                                    cx.notify();
                                }
                            })),
                    )
                    .child(
                        button(
                            "article-save",
                            if self.busy {
                                "Saving…"
                            } else {
                                "Save article"
                            },
                            true,
                        )
                        .aria_disabled(!allow_write)
                        .when(!allow_write, |button| button.opacity(0.5))
                        .on_click(cx.listener(|this, _, _, cx| this.save(cx))),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .min_h_0()
                    .flex_1()
                    .px_5()
                    .py_3()
                    .gap_3()
                    .child(single_line("article-title", "Title", &editor.title))
                    .child(single_line("article-topic", "Topic", &editor.topic))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap_2()
                            .child(label("Status"))
                            .children([Status::Draft, Status::Finished].into_iter().map(
                                |status| {
                                    button(status.label(), status.label(), editor.status == status)
                                        .on_click(cx.listener(move |this, _, _, cx| {
                                            if !this.busy
                                                && let Some(editor) = &mut this.editor
                                            {
                                                editor.status = status;
                                                cx.notify();
                                            }
                                        }))
                                },
                            )),
                    )
                    .when_some(editor.validation, |editor, error| {
                        editor.child(div().text_color(rgb(WARN)).child(error))
                    })
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap_1()
                            .flex_1()
                            .min_h_0()
                            .child(label("Content"))
                            .child(
                                text_area("article-content")
                                    .state(editor.content.downgrade())
                                    .aria_label("Article content")
                                    .accepts_input(!self.busy)
                                    .caret_color(gpui::rgb_to_hsla(rgb(TEXT)))
                                    .w_full()
                                    .flex_1()
                                    .min_h_0()
                                    .whitespace_normal()
                                    .overflow_y_scroll()
                                    .px_3()
                                    .py_2()
                                    .bg(rgb(RAISED))
                                    .border_1()
                                    .border_color(rgb(BORDER))
                                    .focus(|style| style.border_color(rgb(ACCENT))),
                            ),
                    ),
            )
    }
}

impl Render for ArticlesPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let write = self.can_write() && self.editor.is_none();
        let reader = if let Some(editor) = &self.editor {
            self.editor_view(editor, cx).into_any_element()
        } else if let Some(article) = self.article() {
            self.reader_view(article, cx).into_any_element()
        } else {
            let text = if self.load_failed {
                "The article library is unavailable."
            } else if self.library.is_none() {
                "Opening the article library…"
            } else {
                "Use New article to start your library."
            };
            empty_reader(text)
        };
        div()
            .size_full()
            .min_h_0()
            .flex()
            .flex_col()
            .gap_3()
            .child(
                div()
                    .flex_none()
                    .flex()
                    .items_center()
                    .gap_2()
                    .child(heading("Articles").mr_auto())
                    .child(
                        button("article-new", "New article", true)
                            .aria_disabled(!write)
                            .when(!write, |button| button.opacity(0.5))
                            .on_click(
                                cx.listener(|this, _, window, cx| this.edit(true, window, cx)),
                            ),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_1()
                    .min_h_0()
                    .gap_3()
                    .child(self.library_view(cx))
                    .child(reader),
            )
    }
}

fn status_label(status: Status) -> Div {
    div()
        .text_xs()
        .font_weight(FontWeight::SEMIBOLD)
        .text_color(rgb(if status == Status::Draft { WARN } else { MUTED }))
        .child(status.label())
}

fn empty_reader(message: &'static str) -> AnyElement {
    panel()
        .flex_1()
        .items_center()
        .justify_center()
        .p_5()
        .child(muted(message))
        .into_any_element()
}

#[derive(Debug, PartialEq, Eq)]
enum ReaderBlock {
    Heading(String),
    Text(String),
    Code(String),
}

fn reader_blocks(content: &str, title: &str) -> Vec<ReaderBlock> {
    let mut blocks = Vec::new();
    let mut paragraph = String::new();
    let mut fenced = false;
    let flush = |blocks: &mut Vec<ReaderBlock>, paragraph: &mut String, fenced: bool| {
        if !paragraph.is_empty() {
            let text = std::mem::take(paragraph);
            blocks.push(if fenced {
                ReaderBlock::Code(text)
            } else {
                ReaderBlock::Text(text)
            });
        }
    };
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("```") {
            flush(&mut blocks, &mut paragraph, fenced);
            fenced = !fenced;
            continue;
        }
        if !fenced {
            if trimmed.is_empty() {
                flush(&mut blocks, &mut paragraph, false);
                continue;
            }
            let marker_width = trimmed.bytes().take_while(|byte| *byte == b'#').count();
            if (1..=6).contains(&marker_width)
                && let Some(heading) = trimmed[marker_width..].strip_prefix(' ')
            {
                flush(&mut blocks, &mut paragraph, false);
                if !blocks.is_empty() || heading != title {
                    blocks.push(ReaderBlock::Heading(heading.to_owned()));
                }
                continue;
            }
        }
        if !paragraph.is_empty() {
            paragraph.push('\n');
        }
        paragraph.push_str(line);
    }
    flush(&mut blocks, &mut paragraph, fenced);
    blocks
}

fn render_block(block: &ReaderBlock) -> Div {
    match block {
        ReaderBlock::Heading(text) => label(text.clone()).text_lg().mt_2(),
        ReaderBlock::Text(text) => div().text_base().whitespace_normal().child(text.clone()),
        ReaderBlock::Code(text) => div()
            .px_3()
            .py_2()
            .text_sm()
            .whitespace_normal()
            .bg(rgb(SURFACE))
            .border_1()
            .border_color(rgb(BORDER))
            .child(text.clone()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reader_sections_preserve_code_and_split_paragraphs() {
        let input = "# Research\r\n\r\nOne line\r\ncontinues.\r\n\r\n## Data\r\n```article-visual\r\n# Raw chart data\r\n```\r\n";
        assert_eq!(
            reader_blocks(input, "Research"),
            [
                ReaderBlock::Text("One line\ncontinues.".into()),
                ReaderBlock::Heading("Data".into()),
                ReaderBlock::Code("# Raw chart data".into()),
            ]
        );
    }
}
