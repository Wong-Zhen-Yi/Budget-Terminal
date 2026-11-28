use super::{
    Mode, VisiblePanels,
    drawings::{Anchor, Drawing, candle_coordinate, clip_segment},
    model::{Indicators, PriceScale, timestamp_label},
    pointer_bar,
};
use crate::ui::{ACCENT, BORDER, MUTED, RAISED, STRONG, TEXT, WARN};
use budget_terminal_gpui::market::Candle;
use gpui::{
    App, Bounds, ContentMask, PaintQuad, PathBuilder, Pixels, Point, TextAlign, TextRun, Window,
    point, px, rgb, rgba, size,
};
use std::{ops::Range, sync::Arc};

const UP: u32 = 0x26c281;
const DOWN: u32 = 0xf0554e;
const MA: u32 = 0xe0a34a;
const RSI: u32 = 0x9d7ce0;
const AXIS_WIDTH: f32 = 85.;

#[derive(Clone, Copy)]
struct PlotGeometry {
    plot: Bounds<Pixels>,
    price: Bounds<Pixels>,
    volume: Option<Bounds<Pixels>>,
    rsi: Option<Bounds<Pixels>>,
}

impl PlotGeometry {
    fn new(bounds: Bounds<Pixels>, panels: VisiblePanels) -> Option<Self> {
        if bounds.size.width < px(AXIS_WIDTH + 65.) || bounds.size.height < px(88.) {
            return None;
        }
        let top_left = bounds.origin + point(px(9.), px(12.));
        let width = bounds.size.width - px(AXIS_WIDTH + 9.);
        let height = bounds.size.height - px(40.);
        let volume_height = if panels.volume {
            height * if panels.rsi { 0.15 } else { 0.2 }
        } else {
            px(0.)
        };
        let rsi_height = if panels.rsi { height * 0.22 } else { px(0.) };
        let price_height = height - volume_height - rsi_height;
        let panel = |offset, height| {
            Bounds::new(point(top_left.x, top_left.y + offset), size(width, height))
        };
        Some(Self {
            plot: panel(px(0.), height),
            price: panel(px(0.), price_height),
            volume: panels.volume.then(|| panel(price_height, volume_height)),
            rsi: panels
                .rsi
                .then(|| panel(price_height + volume_height, rsi_height)),
        })
    }
}

#[derive(Clone, Copy)]
pub(super) struct Scene {
    geometry: PlotGeometry,
    scale: PriceScale,
}

impl Scene {
    pub fn plot(self) -> Bounds<Pixels> {
        self.geometry.plot
    }

    pub fn anchor(self, candles: &[Candle], pointer: Point<Pixels>) -> Option<Anchor> {
        let price = self.geometry.price;
        if candles.is_empty() || !price.contains(&pointer) {
            return None;
        }
        let bar = pointer_bar(price, pointer.x, candles.len());
        let height = (pointer.y - price.origin.y) / price.size.height;
        Some(Anchor {
            timestamp: candles[bar].timestamp,
            price: self.scale.value(height),
        })
    }

    fn segment(
        self,
        candles: &[Candle],
        view: &Range<usize>,
        drawing: Drawing,
    ) -> Option<(Point<Pixels>, Point<Pixels>)> {
        let to_point = |anchor: Anchor| {
            let index = candle_coordinate(candles, anchor.timestamp);
            (
                (index - view.start as f64 + 0.5) / view.len() as f64,
                self.scale.raw_fraction(anchor.price),
            )
        };
        let (start, end) = match drawing {
            Drawing::Horizontal { price } => {
                let y = self.scale.raw_fraction(price);
                ((0., y), (1., y))
            }
            Drawing::Trend { start, end } => (to_point(start), to_point(end)),
        };
        let (start, end) = clip_segment(start, end)?;
        let price = self.geometry.price;
        let from_normalized = |(x, y): (f64, f64)| {
            price.origin + point(price.size.width * x as f32, price.size.height * y as f32)
        };
        Some((from_normalized(start), from_normalized(end)))
    }

    pub fn hit_test(
        self,
        candles: &[Candle],
        view: &Range<usize>,
        pointer: Point<Pixels>,
        drawings: &[Drawing],
    ) -> Option<usize> {
        if !self.geometry.price.contains(&pointer) {
            return None;
        }
        drawings
            .iter()
            .copied()
            .enumerate()
            .rev()
            .find_map(|(index, drawing)| {
                let (start, end) = self.segment(candles, view, drawing)?;
                let delta = end - start;
                let relative = pointer - start;
                let (dx, dy) = (f32::from(delta.x), f32::from(delta.y));
                let (rx, ry) = (f32::from(relative.x), f32::from(relative.y));
                let length_squared = dx * dx + dy * dy;
                let fraction = if length_squared > 0. {
                    ((rx * dx + ry * dy) / length_squared).clamp(0., 1.)
                } else {
                    0.
                };
                let distance_squared = (rx - fraction * dx).powi(2) + (ry - fraction * dy).powi(2);
                (distance_squared <= 36.).then_some(index)
            })
    }
}

pub(super) struct Frame {
    pub bars: Arc<[Candle]>,
    pub indicators: Arc<Indicators>,
    pub view: Range<usize>,
    pub mode: Mode,
    pub panels: VisiblePanels,
    pub pointer: Option<Point<Pixels>>,
    pub show_clock: bool,
    pub drawings: Arc<[Drawing]>,
    pub selected: Option<usize>,
    pub draft: Option<Anchor>,
}

impl Frame {
    pub fn scene(&self, bounds: Bounds<Pixels>) -> Option<Scene> {
        let geometry = PlotGeometry::new(bounds, self.panels)?;
        let candles = self.bars.get(self.view.clone())?;
        let average = &self.indicators.moving_average[self.view.clone()];
        let overlays = average
            .iter()
            .copied()
            .flatten()
            .filter(|_| self.panels.average);
        let scale = PriceScale::new(candles, self.mode == Mode::Candles, overlays)?;
        Some(Scene { geometry, scale })
    }

    pub fn paint(self, bounds: Bounds<Pixels>, scene: Scene, window: &mut Window, cx: &mut App) {
        let Scene { geometry, scale } = scene;
        let candles = &self.bars[self.view.clone()];
        let average = &self.indicators.moving_average[self.view.clone()];
        let plot = geometry.plot;
        let step = plot.size.width / candles.len() as f32;
        let x = |index: usize| plot.origin.x + step * (index as f32 + 0.5);

        window.with_content_mask(
            Some(ContentMask {
                bounds,
                ..Default::default()
            }),
            |window| {
                paint_price_axis(geometry.price, scale, window, cx);
                let ticks = ((f32::from(plot.size.width) / 118.) as usize).clamp(2, 8);
                let last = candles.len() - 1;
                let mut previous = None;
                for tick in 0..ticks {
                    let index = last * tick / (ticks - 1);
                    if previous == Some(index) {
                        continue;
                    }
                    previous = Some(index);
                    let axis_x = x(index);
                    rect(
                        window,
                        axis_x,
                        plot.origin.y,
                        px(1.),
                        plot.size.height,
                        BORDER,
                    );
                    let time = timestamp_label(candles[index].timestamp, self.show_clock);
                    let left = (axis_x - px(38.)).clamp(
                        plot.origin.x,
                        (plot.top_right().x - px(75.)).max(plot.origin.x),
                    );
                    text(
                        window,
                        cx,
                        point(left, plot.bottom_left().y + px(6.)),
                        time,
                        MUTED,
                    );
                }

                paint_prices(window, geometry.price, candles, step, x, scale, self.mode);
                if self.panels.average {
                    let y = |value| price_y(geometry.price, scale, value);
                    paint_series(window, average.iter().copied(), x, y, MA);
                }
                self.paint_drawings(scene, window, cx);
                if let Some(volume) = geometry.volume {
                    paint_volume(window, cx, volume, candles, step, x);
                }
                if let Some(rsi) = geometry.rsi {
                    paint_rsi(window, cx, rsi, x, &self.indicators, self.view.clone());
                }

                rect(
                    window,
                    plot.top_right().x,
                    plot.origin.y,
                    px(1.),
                    plot.size.height,
                    STRONG,
                );
                rect(
                    window,
                    plot.origin.x,
                    plot.bottom_left().y,
                    plot.size.width,
                    px(1.),
                    STRONG,
                );

                if let Some(pointer) = self.pointer.filter(|p| plot.contains(p)) {
                    let index = pointer_bar(plot, pointer.x, candles.len());
                    let crosshair_x = x(index);
                    rect(
                        window,
                        crosshair_x,
                        plot.origin.y,
                        px(1.),
                        plot.size.height,
                        MUTED,
                    );
                    if geometry.price.contains(&pointer) {
                        let ratio =
                            (pointer.y - geometry.price.origin.y) / geometry.price.size.height;
                        rect(
                            window,
                            plot.origin.x,
                            pointer.y,
                            plot.size.width,
                            px(1.),
                            MUTED,
                        );
                        rect(
                            window,
                            plot.top_right().x + px(1.),
                            pointer.y - px(8.),
                            px(AXIS_WIDTH - 1.),
                            px(17.),
                            RAISED,
                        );
                        text(
                            window,
                            cx,
                            point(plot.top_right().x + px(6.), pointer.y - px(8.)),
                            scale.tick(ratio),
                            TEXT,
                        );
                    }
                }
            },
        );
    }
    fn paint_drawings(&self, scene: Scene, window: &mut Window, cx: &mut App) {
        for (index, drawing) in self.drawings.iter().copied().enumerate() {
            let selected = self.selected == Some(index);
            self.paint_drawing(
                scene,
                window,
                drawing,
                rgb(if selected { WARN } else { ACCENT }),
                selected,
            );
            if selected
                && let Drawing::Horizontal { price } = drawing
                && (0. ..=1.).contains(&scene.scale.raw_fraction(price))
            {
                let pane = scene.geometry.price;
                let y = price_y(pane, scene.scale, price);
                text(
                    window,
                    cx,
                    point(pane.top_right().x + px(6.), y - px(8.)),
                    compact_value(price),
                    WARN,
                );
            }
        }
        if let Some((start, pointer)) = self.draft.zip(self.pointer)
            && let Some(end) = scene.anchor(&self.bars[self.view.clone()], pointer)
            && start != end
        {
            self.paint_drawing(
                scene,
                window,
                Drawing::Trend { start, end },
                rgba(0x2f6fd0a0),
                false,
            );
        }
    }

    fn paint_drawing(
        &self,
        scene: Scene,
        window: &mut Window,
        drawing: Drawing,
        color: impl Into<gpui::Background>,
        selected: bool,
    ) {
        let Some((start, end)) = scene.segment(&self.bars, &self.view, drawing) else {
            return;
        };
        let mut path = PathBuilder::stroke(px(if selected { 2. } else { 1.5 }));
        path.move_to(start);
        path.line_to(end);
        if let Ok(path) = path.build() {
            window.with_content_mask(
                Some(ContentMask {
                    bounds: scene.geometry.price,
                    ..Default::default()
                }),
                |window| {
                    window.paint_path(path, color);
                },
            );
        }
    }
}

fn paint_price_axis(price: Bounds<Pixels>, scale: PriceScale, window: &mut Window, cx: &mut App) {
    // Keep the endpoint labels one line above the panes and the time axis.
    let tick_count = ((f32::from(price.size.height) / 35.) as usize).clamp(2, 6);
    for tick in 0..tick_count {
        let ratio = (tick as f32 + 0.5) / tick_count as f32;
        let y = price.origin.y + price.size.height * ratio;
        rect(window, price.origin.x, y, price.size.width, px(1.), BORDER);
        text(
            window,
            cx,
            point(price.top_right().x + px(6.), y - px(8.)),
            scale.tick(ratio),
            MUTED,
        );
    }
}

fn paint_prices(
    window: &mut Window,
    area: Bounds<Pixels>,
    candles: &[Candle],
    step: Pixels,
    x: impl Fn(usize) -> Pixels + Copy,
    scale: PriceScale,
    mode: Mode,
) {
    let y = |value| price_y(area, scale, value);
    window.with_content_mask(
        Some(ContentMask {
            bounds: area,
            ..Default::default()
        }),
        |window| {
            if mode == Mode::Candles {
                let width = (step * 0.66).clamp(px(1.), px(20.));
                for (index, candle) in candles.iter().enumerate() {
                    let x = x(index);
                    let high = y(candle.high);
                    let low = y(candle.low);
                    let open = y(candle.open);
                    let close = y(candle.close);
                    let color = candle_color(candle);
                    rect(window, x, high, px(1.), (low - high).max(px(1.)), color);
                    rect(
                        window,
                        x - width / 2.,
                        open.min(close),
                        width,
                        (open - close).abs().max(px(1.)),
                        color,
                    );
                }
            } else {
                let closes = candles.iter().map(|bar| Some(bar.close));
                if mode == Mode::Area && candles.len() > 1 {
                    let mut area_path = PathBuilder::fill();
                    let bottom = area.bottom_left().y;
                    area_path.move_to(point(x(0), bottom));
                    for (index, bar) in candles.iter().enumerate() {
                        area_path.line_to(point(x(index), y(bar.close)));
                    }
                    area_path.line_to(point(x(candles.len() - 1), bottom));
                    area_path.close();
                    if let Ok(path) = area_path.build() {
                        window.paint_path(path, rgba(0x2f6fd038));
                    }
                }
                paint_series(window, closes, x, y, ACCENT);
            }
        },
    );
}

fn paint_volume(
    window: &mut Window,
    cx: &mut App,
    panel: Bounds<Pixels>,
    candles: &[Candle],
    step: Pixels,
    x: impl Fn(usize) -> Pixels,
) {
    rect(
        window,
        panel.origin.x,
        panel.origin.y,
        panel.size.width,
        px(1.),
        STRONG,
    );
    let cap = candles
        .iter()
        .filter_map(|candle| candle.volume)
        .filter(|volume| volume.is_finite() && *volume >= 0.)
        .reduce(f64::max);
    let right = point(panel.top_right().x + px(6.), panel.origin.y + px(2.));
    text(
        window,
        cx,
        right,
        match cap {
            Some(value) => compact_volume(value),
            None => "Vol —".into(),
        },
        MUTED,
    );
    if let Some(cap) = cap.filter(|cap| *cap > 0.) {
        let width = (step * 0.66).clamp(px(1.), px(20.));
        let bottom = panel.bottom_left().y;
        for (index, candle) in candles.iter().enumerate() {
            if let Some(volume) = candle
                .volume
                .filter(|volume| volume.is_finite() && *volume > 0.)
            {
                let height = (panel.size.height - px(4.)) * (volume / cap) as f32;
                let color = rgba(candle_color(candle) << 8 | 0x87);
                window.paint_quad(
                    PaintQuad::new(Bounds::new(
                        point(x(index) - width / 2., bottom - height),
                        size(width, height),
                    ))
                    .background(color),
                );
            }
        }
    }
}

fn paint_rsi(
    window: &mut Window,
    cx: &mut App,
    panel: Bounds<Pixels>,
    x: impl Fn(usize) -> Pixels + Copy,
    indicators: &Indicators,
    view: std::ops::Range<usize>,
) {
    let y = |value: f64| panel.origin.y + panel.size.height * (1. - value as f32 / 100.);
    rect(
        window,
        panel.origin.x,
        panel.origin.y,
        panel.size.width,
        px(1.),
        STRONG,
    );
    for value in [30., 70.] {
        rect(
            window,
            panel.origin.x,
            y(value),
            panel.size.width,
            px(1.),
            BORDER,
        );
        text(
            window,
            cx,
            point(panel.top_right().x + px(6.), y(value) - px(8.)),
            format!("{value:.0}"),
            MUTED,
        );
    }
    if indicators.rsi[view.clone()].iter().all(Option::is_none) {
        let start = point(panel.origin.x + px(4.), panel.origin.y + px(2.));
        text(window, cx, start, "RSI needs 15 bars".into(), MUTED);
    }
    paint_series(
        window,
        indicators.rsi[view.clone()].iter().copied(),
        x,
        y,
        RSI,
    );
    paint_series(
        window,
        indicators.rsi_average[view].iter().copied(),
        x,
        y,
        MUTED,
    );
}

fn paint_series(
    window: &mut Window,
    values: impl IntoIterator<Item = Option<f64>>,
    x: impl Fn(usize) -> Pixels,
    y: impl Fn(f64) -> Pixels,
    color: u32,
) {
    let mut path = PathBuilder::stroke(px(1.4));
    let mut points: usize = 0;
    let mut first = point(px(0.), px(0.));
    let dot = |window: &mut Window, center: Point<Pixels>| {
        rect(
            window,
            center.x - px(1.),
            center.y - px(1.),
            px(3.),
            px(3.),
            color,
        );
    };
    for (index, value) in values.into_iter().enumerate() {
        if let Some(value) = value.filter(|value| value.is_finite()) {
            let point = point(x(index), y(value));
            if points == 0 {
                first = point;
                path.move_to(point);
            } else {
                path.line_to(point);
            }
            points += 1;
        } else {
            if points == 1 {
                dot(window, first);
            }
            points = 0;
        }
    }
    if points == 1 {
        dot(window, first);
    }
    if let Ok(path) = path.build() {
        window.paint_path(path, rgb(color));
    }
}

fn price_y(panel: Bounds<Pixels>, scale: PriceScale, price: f64) -> Pixels {
    panel.origin.y + panel.size.height * scale.fraction(price)
}

fn candle_color(candle: &Candle) -> u32 {
    if candle.close >= candle.open {
        UP
    } else {
        DOWN
    }
}

pub(super) fn compact_volume(value: f64) -> String {
    for (divisor, suffix) in [(1e12, "T"), (1e9, "B"), (1e6, "M"), (1e3, "K")] {
        if value >= divisor {
            return format!("{:.2}{suffix}", value / divisor);
        }
    }
    format!("{value:.0}")
}

pub(super) fn compact_value(value: f64) -> String {
    if value.abs() >= 1e9 || (value != 0. && value.abs() < 0.000001) {
        return format!("{value:.5e}");
    }
    let decimals = if value != 0. && value.abs() < 1. {
        6
    } else {
        2
    };
    format!("{value:.decimals$}")
}

fn rect(window: &mut Window, x: Pixels, y: Pixels, width: Pixels, height: Pixels, color: u32) {
    window.paint_quad(
        PaintQuad::new(Bounds::new(point(x, y), size(width, height))).background(rgb(color)),
    );
}

fn text(window: &mut Window, cx: &mut App, origin: Point<Pixels>, value: String, color: u32) {
    let run = TextRun {
        len: value.len(),
        font: window.text_style().font(),
        color: gpui::rgb_to_hsla(rgb(color)),
        background_color: None,
        letter_spacing: None,
        underline: None,
        strikethrough: None,
    };
    let line = window
        .text_system()
        .shape_line(value.into(), px(11.), &[run]);
    let _ = line.paint(origin, px(17.), TextAlign::Left, None, window, cx);
}
