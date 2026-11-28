use crate::ui::{
    ACCENT, BORDER, MUTED, RAISED, SURFACE, TEXT, WARN, button, heading, label, muted, panel,
};
use budget_terminal_gpui::finance::{
    self, Currency, Edit, FinanceBook, FinanceEntry, Frequency, GoalEdit, RowEdit, RowKind,
};
use gpui::{
    AnyElement, Context, Div, Entity, FontWeight, Render, SharedString, Window, div, prelude::*,
    px, rgb,
};
use gpui_ce_elements::editable_text::{EditableTextState, StringStorage, text_input};
use serde_json::value::RawValue;
use std::path::PathBuf;

enum Target {
    Goal,
    Row { kind: RowKind, id: Option<String> },
}

struct Editor {
    target: Target,
    frequency: Frequency,
    confirm_remove: bool,
    title: Entity<EditableTextState>,
    amount: Entity<EditableTextState>,
    currency: Currency,
    validation: Option<&'static str>,
}

pub struct FinancePage {
    directory: PathBuf,
    archive: Option<Box<RawValue>>,
    book: Option<FinanceBook>,
    editor: Option<Editor>,
    obscured: bool,
    busy: bool,
    error: Option<&'static str>,
}

impl FinancePage {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            archive: None,
            book: None,
            editor: None,
            obscured: false,
            busy: true,
            error: None,
        }
    }

    pub fn load(&mut self, archive: Option<Box<RawValue>>, cx: &mut Context<Self>) {
        self.archive = archive;
        self.busy = true;
        let archive = self.archive.clone();
        let directory = self.directory.clone();
        let load =
            cx.background_spawn(async move { finance::load(&directory, archive.as_deref()) });
        cx.spawn(async move |this, cx| {
            let result = load.await;
            this.update(cx, |this, cx| {
                this.busy = false;
                match result {
                    Ok(book) => {
                        this.book = Some(book);
                        this.error = None;
                    }
                    Err(error) => this.error = Some(error),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    pub fn error(&self) -> Option<&'static str> {
        self.error
    }

    fn edit_goal(&mut self, cx: &mut Context<Self>) {
        let Some(book) = &self.book else { return };
        if self.busy {
            return;
        }
        self.editor = Some(Editor::new(
            Target::Goal,
            &book.goal.title,
            book.goal.target_amount.as_str(),
            book.goal.currency,
            Frequency::Monthly,
            cx,
        ));
        cx.notify();
    }

    fn edit_row(&mut self, kind: RowKind, id: Option<String>, cx: &mut Context<Self>) {
        let Some(book) = &self.book else { return };
        if self.busy {
            return;
        }
        let (description, amount, currency, frequency) = match (kind, id.as_deref()) {
            (_, None) => ("", "0", book.totals_currency, Frequency::Monthly),
            (RowKind::Bill, Some(id)) => {
                let Some(row) = book.recurring_bills.iter().find(|row| row.id == id) else {
                    return;
                };
                (
                    row.desc.as_str(),
                    row.amount.as_str(),
                    row.currency,
                    row.frequency,
                )
            }
            (kind, Some(id)) => {
                let rows = if kind == RowKind::Cash {
                    &book.cash
                } else {
                    &book.debt
                };
                let Some(row) = rows.iter().find(|row| row.id == id) else {
                    return;
                };
                (
                    row.desc.as_str(),
                    row.amount.as_str(),
                    Currency::Sgd,
                    Frequency::Monthly,
                )
            }
        };
        self.editor = Some(Editor::new(
            Target::Row { kind, id },
            description,
            amount,
            currency,
            frequency,
            cx,
        ));
        cx.notify();
    }

    fn save_edit(&mut self, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        let Some(editor) = &mut self.editor else {
            return;
        };
        let title = editor.title.read(cx).as_str().to_owned();
        let amount = editor.amount.read(cx).as_str().to_owned();
        let edit = match &editor.target {
            Target::Goal => Edit::Goal(GoalEdit {
                title,
                amount,
                currency: editor.currency,
            }),
            Target::Row { kind, id } => {
                if editor.confirm_remove
                    && let Some(id) = id
                {
                    Edit::RemoveRow {
                        kind: *kind,
                        id: id.clone(),
                    }
                } else {
                    Edit::SaveRow(RowEdit {
                        kind: *kind,
                        id: id.clone(),
                        description: title,
                        amount,
                        currency: editor.currency,
                        frequency: editor.frequency,
                    })
                }
            }
        };
        editor.validation = edit.validate().err();
        cx.notify();
        if editor.validation.is_some() {
            return;
        }
        let directory = self.directory.clone();
        let archive = self.archive.clone();
        self.busy = true;
        let save =
            cx.background_spawn(async move { finance::save(&directory, archive.as_deref(), edit) });
        cx.spawn(async move |this, cx| {
            let result = save.await;
            this.update(cx, |this, cx| {
                this.busy = false;
                match result {
                    Ok(book) => {
                        this.editor = None;
                        this.book = Some(book);
                        this.error = None;
                    }
                    Err(error) => {
                        this.error = Some(error);
                        if let Some(editor) = &mut this.editor {
                            editor.validation = Some(error);
                        }
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn goal_view(&self, book: &FinanceBook, cx: &mut Context<Self>) -> AnyElement {
        if let Some(editor) = &self.editor {
            let is_goal = matches!(editor.target, Target::Goal);
            let is_bill = matches!(
                editor.target,
                Target::Row {
                    kind: RowKind::Bill,
                    ..
                }
            );
            let existing = matches!(editor.target, Target::Row { id: Some(_), .. });
            if editor.confirm_remove {
                return panel()
                    .px_5()
                    .py_3()
                    .gap_2()
                    .child(label("Remove this finance record?"))
                    .child(
                        div()
                            .flex()
                            .gap_2()
                            .child(
                                button("confirm-remove", "Remove record", false)
                                    .on_click(cx.listener(|this, _, _, cx| this.save_edit(cx))),
                            )
                            .child(button("keep-record", "Keep record", false).on_click(
                                cx.listener(|this, _, _, cx| {
                                    if !this.busy
                                        && let Some(editor) = &mut this.editor
                                    {
                                        editor.confirm_remove = false;
                                        cx.notify();
                                    }
                                }),
                            )),
                    )
                    .when_some(editor.validation, |view, error| {
                        view.child(div().text_color(rgb(WARN)).child(error))
                    })
                    .into_any_element();
            }
            let input = |id, name, state: &Entity<EditableTextState>| {
                text_input(id)
                    .state(state.downgrade())
                    .placeholder(name)
                    .caret_color(gpui::rgb_to_hsla(rgb(TEXT)))
                    .min_h_auto()
                    .max_h_auto()
                    .whitespace_nowrap()
                    .px_3()
                    .py_2()
                    .bg(rgb(SURFACE))
                    .border_1()
                    .border_color(rgb(BORDER))
                    .focus(|style| style.border_color(rgb(ACCENT)))
            };
            return panel()
                .px_5()
                .py_3()
                .gap_2()
                .child(
                    div()
                        .flex()
                        .flex_wrap()
                        .items_center()
                        .gap_2()
                        .child(
                            input(
                                "goal-title",
                                if is_goal { "Goal title" } else { "Description" },
                                &editor.title,
                            )
                            .min_w_0()
                            .flex_1(),
                        )
                        .child(input("goal-amount", "Target amount", &editor.amount).w(px(130.)))
                        .children(
                            (is_goal || is_bill)
                                .then_some([Currency::Sgd, Currency::Usd])
                                .into_iter()
                                .flatten()
                                .map(|currency| {
                                    button(
                                        currency.label(),
                                        currency.label(),
                                        editor.currency == currency,
                                    )
                                    .on_click(cx.listener(
                                        move |this, _, _, cx| {
                                            if !this.busy
                                                && let Some(editor) = &mut this.editor
                                            {
                                                editor.currency = currency;
                                                cx.notify();
                                            }
                                        },
                                    ))
                                }),
                        )
                        .when(is_bill, |view| {
                            view.child(
                                button("bill-frequency", editor.frequency.label(), false).on_click(
                                    cx.listener(|this, _, _, cx| {
                                        if !this.busy
                                            && let Some(editor) = &mut this.editor
                                        {
                                            editor.frequency = match editor.frequency {
                                                Frequency::Monthly => Frequency::Yearly,
                                                Frequency::Yearly => Frequency::Monthly,
                                            };
                                            cx.notify();
                                        }
                                    }),
                                ),
                            )
                        })
                        .when(existing, |view| {
                            view.child(button("remove-finance", "Remove", false).on_click(
                                cx.listener(|this, _, _, cx| {
                                    if !this.busy
                                        && let Some(editor) = &mut this.editor
                                    {
                                        editor.confirm_remove = true;
                                        editor.validation = None;
                                        cx.notify();
                                    }
                                }),
                            ))
                        })
                        .child(
                            button(
                                "save-goal",
                                if self.busy { "Saving…" } else { "Save" },
                                false,
                            )
                            .on_click(cx.listener(|this, _, _, cx| this.save_edit(cx))),
                        )
                        .child(button("cancel-goal", "Cancel", false).on_click(cx.listener(
                            |this, _, _, cx| {
                                if !this.busy {
                                    this.editor = None;
                                    cx.notify();
                                }
                            },
                        ))),
                )
                .when_some(editor.validation, |view, error| {
                    view.child(div().text_color(rgb(WARN)).child(error))
                })
                .into_any_element();
        }
        panel()
            .px_5()
            .py_3()
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap_3()
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap_1()
                            .child(muted("Net worth goal"))
                            .child(div().text_lg().font_weight(FontWeight::SEMIBOLD).child(
                                if self.obscured {
                                    "••••••".into()
                                } else {
                                    book.goal.title.clone()
                                },
                            )),
                    )
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap_3()
                            .child(div().text_lg().font_weight(FontWeight::SEMIBOLD).child(
                                if self.obscured {
                                    "••••••".into()
                                } else {
                                    format!(
                                        "{} {}",
                                        book.goal.currency.label(),
                                        book.goal.target_amount.as_str()
                                    )
                                },
                            ))
                            .when(!self.obscured, |view| {
                                view.child(
                                    button("edit-goal", "Edit goal", false)
                                        .on_click(cx.listener(|this, _, _, cx| this.edit_goal(cx))),
                                )
                            }),
                    ),
            )
            .into_any_element()
    }

    fn book_view(&self, cx: &mut Context<Self>) -> AnyElement {
        let Some(book) = &self.book else {
            return panel()
                .p_6()
                .when(self.error.is_some(), |view| {
                    view.child(muted("Finance records are unavailable."))
                })
                .into_any_element();
        };
        div()
            .flex()
            .flex_col()
            .flex_1()
            .min_h_0()
            .gap_3()
            .child(self.goal_view(book, cx))
            .child(
                div()
                    .flex()
                    .flex_1()
                    .min_h_0()
                    .gap_3()
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .w(px(310.))
                            .min_h_0()
                            .gap_3()
                            .child(self.accounts(
                                "cash-balances",
                                "Cash balances",
                                RowKind::Cash,
                                &book.cash,
                                cx,
                            ))
                            .child(self.accounts(
                                "debt-balances",
                                "Debt balances",
                                RowKind::Debt,
                                &book.debt,
                                cx,
                            )),
                    )
                    .child(
                        panel()
                            .flex_1()
                            .min_w_0()
                            .min_h_0()
                            .overflow_hidden()
                            .child(self.section_header("Recurring bills", RowKind::Bill, cx))
                            .child(
                                div()
                                    .id("recurring-bills")
                                    .flex_1()
                                    .min_h_0()
                                    .overflow_y_scroll()
                                    .when(book.recurring_bills.is_empty(), |list| {
                                        list.child(muted("No recurring bills.").p_4())
                                    })
                                    .children(book.recurring_bills.iter().map(|bill| {
                                        row(
                                            &bill.desc,
                                            bill.frequency.label(),
                                            &format!(
                                                "{} {}",
                                                bill.currency.label(),
                                                bill.amount.as_str()
                                            ),
                                            self.obscured,
                                        )
                                        .when(
                                            !self.obscured,
                                            |view| {
                                                view.child(self.row_button(
                                                    RowKind::Bill,
                                                    &bill.id,
                                                    cx,
                                                ))
                                            },
                                        )
                                    })),
                            ),
                    ),
            )
            .into_any_element()
    }
    fn section_header(&self, title: &'static str, kind: RowKind, cx: &mut Context<Self>) -> Div {
        div()
            .px_4()
            .py_2()
            .bg(rgb(RAISED))
            .flex()
            .items_center()
            .justify_between()
            .child(label(title))
            .when(!self.obscured, |view| {
                view.child(
                    button(("add-finance", kind as usize), "Add", false)
                        .on_click(cx.listener(move |this, _, _, cx| this.edit_row(kind, None, cx))),
                )
            })
    }

    fn row_button(&self, kind: RowKind, id: &str, cx: &mut Context<Self>) -> impl IntoElement {
        let id = id.to_owned();
        button(
            SharedString::from(format!("edit-finance-{}-{id}", kind as usize)),
            "Edit",
            false,
        )
        .on_click(cx.listener(move |this, _, _, cx| this.edit_row(kind, Some(id.clone()), cx)))
    }

    fn accounts(
        &self,
        id: &'static str,
        title: &'static str,
        kind: RowKind,
        entries: &[FinanceEntry],
        cx: &mut Context<Self>,
    ) -> Div {
        panel()
            .flex_1()
            .min_h_0()
            .overflow_hidden()
            .child(self.section_header(title, kind, cx))
            .child(
                div()
                    .id(id)
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .when(entries.is_empty(), |list| {
                        list.child(muted("No saved entries.").p_4())
                    })
                    .children(entries.iter().map(|entry| {
                        row(
                            &entry.desc,
                            "",
                            &format!("SGD {}", entry.amount.as_str()),
                            self.obscured,
                        )
                        .when(!self.obscured, |view| {
                            view.child(self.row_button(kind, &entry.id, cx))
                        })
                    })),
            )
    }
}

impl Editor {
    fn new(
        target: Target,
        title: &str,
        amount: &str,
        currency: Currency,
        frequency: Frequency,
        cx: &mut Context<FinancePage>,
    ) -> Self {
        let input = |value: &str, cx: &mut Context<FinancePage>| {
            cx.new(|cx| {
                let mut input = EditableTextState::new(StringStorage::default(), cx);
                input.emplace(value, cx);
                input
            })
        };
        Self {
            target,
            title: input(title, cx),
            amount: input(amount, cx),
            currency,
            frequency,
            confirm_remove: false,
            validation: None,
        }
    }
}

impl Render for FinancePage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .flex()
            .flex_col()
            .size_full()
            .gap_3()
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(heading("Personal Finance"))
                    .child(
                        button(
                            "obscure-finance",
                            if self.obscured { "Reveal" } else { "Obscure" },
                            self.obscured,
                        )
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.obscured = !this.obscured;
                            if this.obscured {
                                this.editor = None;
                            }
                            cx.notify();
                        })),
                    ),
            )
            .child(self.book_view(cx))
    }
}

fn row(name: &str, interval: &str, value: &str, obscured: bool) -> Div {
    let name: SharedString = if obscured {
        "••••••".into()
    } else {
        name.to_owned().into()
    };
    let value: SharedString = if obscured {
        "••••••".into()
    } else {
        value.to_owned().into()
    };
    div()
        .flex()
        .items_center()
        .px_4()
        .py_3()
        .gap_3()
        .border_b_1()
        .border_color(rgb(BORDER))
        .child(div().min_w_0().flex_1().child(name))
        .child(div().text_color(rgb(MUTED)).child(interval.to_owned()))
        .child(
            div()
                .flex_none()
                .font_weight(FontWeight::SEMIBOLD)
                .child(value),
        )
}
