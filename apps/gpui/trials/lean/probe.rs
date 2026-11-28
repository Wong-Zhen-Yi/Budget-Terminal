// The generated C export takes Lean UInt64 values unboxed and returns a
// one-byte Lean Bool. This executable calls the linked symbol directly.
unsafe extern "C" {
    fn bt_initialize_candle() -> std::ffi::c_int;
    fn bt_candle_in_range(low: u64, high: u64, open: u64, close: u64) -> u8;
}

fn main() {
    // SAFETY: Initialize the runtime once on this thread before using the export.
    assert_eq!(unsafe { bt_initialize_candle() }, 1);
    for (low, high, open, close) in [
        (100, 200, 100, 200),
        (100, 200, 99, 200),
        (100, 200, 100, 201),
        (200, 100, 200, 100),
        (0, 0, 0, 0),
        (u64::MAX - 1, u64::MAX, u64::MAX, u64::MAX - 1),
    ] {
        let expected = low <= open && open <= high && low <= close && close <= high;
        // SAFETY: All arguments have the UInt64 ABI and the runtime is initialized.
        assert_eq!(
            unsafe { bt_candle_in_range(low, high, open, close) },
            u8::from(expected)
        );
    }
    println!("Lean candle proof and Rust ABI checks passed.");
}
