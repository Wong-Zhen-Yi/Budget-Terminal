use budget_terminal_gpui::market::Candle;
use std::{collections::VecDeque, ops::Range};

const DEFAULT_BARS: usize = 90;
const MIN_BARS: usize = 8;

pub(super) const MOVING_AVERAGE_PERIOD: usize = 20;
const RSI_PERIOD: usize = 14;

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub(super) struct Viewport {
    start: usize,
    length: usize,
}

impl Viewport {
    pub fn latest(total: usize) -> Self {
        let length = total.min(DEFAULT_BARS);
        Self {
            start: total - length,
            length,
        }
    }

    pub fn range(self) -> Range<usize> {
        self.start..self.start + self.length
    }

    pub fn pan(self, offset: f32, total: usize) -> Self {
        let start = (self.start as f32 + offset.round())
            .clamp(0., total.saturating_sub(self.length) as f32) as usize;
        Self { start, ..self }
    }

    pub fn zoom(self, factor: f32, anchor: f32, total: usize) -> Self {
        if self.length == 0 || total == 0 {
            return self;
        }
        let target = (self.length as f32 * factor).round();
        let directional = if factor < 1. {
            target.min(self.length as f32 - 1.)
        } else {
            target.max(self.length as f32 + 1.)
        };
        let length = directional.clamp(MIN_BARS.min(total) as f32, total as f32) as usize;
        let start = (self.start as f32 + anchor * (self.length as f32 - length as f32))
            .round()
            .clamp(0., (total - length) as f32) as usize;
        Self { start, length }
    }

    pub fn follow(self, end: usize) -> Self {
        let length = self.length.min(end);
        Self {
            start: end - length,
            length,
        }
    }

    pub fn updated(self, previous: &[Candle], next: &[Candle]) -> Self {
        let matches = previous
            .first()
            .zip(next.first())
            .is_some_and(|(prev, next)| prev.timestamp == next.timestamp);
        if !matches || next.len() < previous.len() {
            return Self::latest(next.len());
        }

        // Follow newly appended bars when the view is at the latest edge.
        if self.range().end == previous.len() {
            return self.follow(next.len());
        }
        self
    }
}

#[derive(Clone, Copy, Debug)]
pub(super) struct PriceScale {
    min: f64,
    max: f64,
    divisor: f64,
}

impl PriceScale {
    pub fn new(
        candles: &[Candle],
        wick_range: bool,
        overlay: impl IntoIterator<Item = f64>,
    ) -> Option<Self> {
        let prices = candles.iter().flat_map(|bar| {
            if wick_range {
                [bar.low, bar.high]
            } else {
                [bar.close, bar.close]
            }
        });
        let (min, max) = prices
            .chain(overlay)
            .filter(|value| value.is_finite())
            .fold((f64::INFINITY, f64::NEG_INFINITY), |(min, max), value| {
                (min.min(value), max.max(value))
            });
        if min > max {
            return None;
        }
        // Normalize before subtracting the extrema so the span stays finite.
        let divisor = min.abs().max(max.abs()).max(f64::MIN_POSITIVE);
        let min = min / divisor;
        let max = max / divisor;
        let padding = ((max - min) * 0.06).max(0.000001);
        Some(Self {
            min: min - padding,
            max: max + padding,
            divisor,
        })
    }

    pub fn raw_fraction(self, value: f64) -> f64 {
        (self.max - value / self.divisor) / (self.max - self.min)
    }

    pub fn fraction(self, value: f64) -> f32 {
        self.raw_fraction(value).clamp(0., 1.) as f32
    }

    pub fn value(self, fraction: f32) -> f64 {
        let value = (self.max - (self.max - self.min) * f64::from(fraction)) * self.divisor;
        value.clamp(f64::MIN, f64::MAX)
    }

    pub fn tick(self, fraction: f32) -> String {
        let value = self.value(fraction);
        let span = (self.max - self.min) * self.divisor;
        if (value != 0. && value.abs() < 0.00001) || value.abs() >= 1e7 {
            return format!("{value:.3e}");
        }
        let decimals = (1. - span.log10().floor()).clamp(2., 8.) as usize;
        format!("{value:.decimals$}")
    }
}

pub(super) struct Indicators {
    pub moving_average: Vec<Option<f64>>,
    pub rsi: Vec<Option<f64>>,
    pub rsi_average: Vec<Option<f64>>,
}

impl Indicators {
    pub fn from_candles(candles: &[Candle]) -> Self {
        let rsi = relative_strength(candles);
        let moving_average = moving_average(
            candles.iter().map(|bar| Some(bar.close)),
            MOVING_AVERAGE_PERIOD,
        );
        let rsi_average = self::moving_average(rsi.iter().copied(), RSI_PERIOD);
        Self {
            moving_average,
            rsi,
            rsi_average,
        }
    }
}

fn moving_average(
    values: impl IntoIterator<Item = Option<f64>>,
    period: usize,
) -> Vec<Option<f64>> {
    let mut window = VecDeque::with_capacity(period + 1);
    let mut sum = 0.;
    values
        .into_iter()
        .map(|value| {
            let Some(value) = value.filter(|value| value.is_finite()) else {
                window.clear();
                sum = 0.;
                return None;
            };
            window.push_back(value);
            sum += value;
            if window.len() > period {
                sum -= window.pop_front().unwrap();
            }
            (window.len() == period && sum.is_finite()).then_some(sum / period as f64)
        })
        .collect()
}

fn relative_strength(candles: &[Candle]) -> Vec<Option<f64>> {
    let mut result = vec![None; candles.len()];
    if candles.len() <= RSI_PERIOD {
        return result;
    }

    let mut gain = 0.;
    let mut loss = 0.;
    for (index, pair) in candles.windows(2).enumerate() {
        let delta = pair[1].close - pair[0].close;
        let next_gain = delta.max(0.);
        let next_loss = (-delta).max(0.);
        match index.cmp(&(RSI_PERIOD - 1)) {
            std::cmp::Ordering::Less => {
                gain += next_gain;
                loss += next_loss;
                continue;
            }
            std::cmp::Ordering::Equal => {
                gain = (gain + next_gain) / RSI_PERIOD as f64;
                loss = (loss + next_loss) / RSI_PERIOD as f64;
            }
            std::cmp::Ordering::Greater => {
                gain = (gain * (RSI_PERIOD - 1) as f64 + next_gain) / RSI_PERIOD as f64;
                loss = (loss * (RSI_PERIOD - 1) as f64 + next_loss) / RSI_PERIOD as f64;
            }
        }
        let rsi = if loss == 0. {
            if gain == 0. { 50. } else { 100. }
        } else {
            100. - 100. / (1. + gain / loss)
        };
        result[index + 1] = rsi.is_finite().then_some(rsi);
    }
    result
}

/// Converts Unix seconds to a civil date without depending on the host time zone.
pub(super) fn timestamp_label(seconds: i64, show_clock: bool) -> String {
    let days = seconds.div_euclid(86_400) + 719_468;
    // The Gregorian calendar repeats every 400 years or 146,097 days.
    let era = days.div_euclid(146_097);
    let day_of_era = days.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_from_march = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_from_march + 2) / 5 + 1;
    let month = (month_from_march + 2) % 12 + 1;
    let year = era * 400 + year_of_era + i64::from(month <= 2);
    if show_clock {
        let minutes = seconds.rem_euclid(86_400) / 60;
        let (hour, minute) = (minutes / 60, minutes % 60);
        format!("{month:02}-{day:02} {hour:02}:{minute:02}")
    } else {
        format!("{year:04}-{month:02}-{day:02}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn candles(closes: impl IntoIterator<Item = f64>) -> Vec<Candle> {
        closes
            .into_iter()
            .enumerate()
            .map(|(index, close)| Candle {
                timestamp: index as i64 * 86_400,
                open: close,
                high: close + 1.,
                low: close - 1.,
                close,
                volume: Some(index as f64),
            })
            .collect()
    }

    #[test]
    fn viewport_zoom_retains_pointer_bar_and_has_no_blank_edges() {
        let initial = Viewport::latest(200);
        assert_eq!(initial.range(), 110..200);
        let zoomed = initial.zoom(0.5, 0.4, 200);
        assert_eq!(zoomed.range(), 128..173);
        assert_eq!(zoomed.pan(-1_000., 200).range(), 0..45);
        assert_eq!(zoomed.pan(1_000., 200).range(), 155..200);
        assert_eq!(zoomed.zoom(0.001, 0., 200).range(), 128..136);
        assert_eq!(zoomed.zoom(100., 0.4, 200).range(), 0..200);
    }

    #[test]
    fn replay_view_can_follow_a_partial_series_without_showing_future_bars() {
        let view = Viewport::latest(200);
        assert_eq!(view.follow(120).range(), 30..120);
        assert_eq!(view.follow(8).range(), 0..8);
        assert_eq!(view.follow(8).follow(9).range(), 1..9);
    }

    #[test]
    fn appended_candles_preserve_history_view_and_follow_latest_view() {
        let input = candles((0..100).map(f64::from));
        let updated = candles((0..102).map(f64::from));
        let latest = Viewport::latest(input.len());
        assert_eq!(latest.updated(&input, &updated).range(), 12..102);
        let earlier = latest.pan(-3., input.len());
        assert_eq!(earlier.updated(&input, &updated), earlier);
        assert_eq!(earlier.updated(&input, &[]).range(), 0..0);
    }

    #[test]
    fn scales_fit_wicks_and_round_trip_even_for_flat_series() {
        let data = candles([100.]);
        let wick_scale = PriceScale::new(&data, true, []).unwrap();
        assert!(wick_scale.fraction(101.) < 0.2);
        assert!(wick_scale.fraction(99.) > 0.8);
        let flat_scale = PriceScale::new(&data, false, []).unwrap();
        assert!((flat_scale.fraction(100.) - 0.5).abs() < f32::EPSILON);
        assert!((flat_scale.value(0.5) - 100.).abs() < 0.00001);
    }

    #[test]
    fn series_have_moving_average_warmup_and_wilder_boundary_values() {
        let rising = candles((1..=29).map(f64::from));
        let indicators = Indicators::from_candles(&rising);
        assert_eq!(indicators.moving_average[0..19], [None; 19]);
        assert_eq!(indicators.moving_average[19], Some(10.5));
        assert_eq!(indicators.moving_average[20], Some(11.5));
        assert_eq!(indicators.rsi[0..14], [None; 14]);
        assert_eq!(indicators.rsi[14], Some(100.));
        assert_eq!(indicators.rsi_average[26], None);
        assert_eq!(indicators.rsi_average[27], Some(100.));
        assert_eq!(relative_strength(&candles([42.; 16]))[15], Some(50.));
        assert_eq!(
            relative_strength(&candles((1..=16).rev().map(f64::from)))[15],
            Some(0.)
        );
    }

    #[test]
    fn timestamps_are_utc_and_correct_at_leap_days_and_before_epoch() {
        assert_eq!(timestamp_label(0, false), "1970-01-01");
        assert_eq!(timestamp_label(-60, true), "12-31 23:59");
        assert_eq!(timestamp_label(1_709_164_800, false), "2024-02-29");
        assert_eq!(timestamp_label(1_709_251_200, false), "2024-03-01");
    }
}
