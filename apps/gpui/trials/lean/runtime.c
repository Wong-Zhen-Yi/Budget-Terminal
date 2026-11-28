#include <lean/lean.h>

extern void lean_initialize_runtime_module(void);
extern lean_obj_res initialize_Candle(uint8_t builtin);

int bt_initialize_candle(void) {
    lean_initialize_runtime_module();
    lean_object *result = initialize_Candle(1);
    int success = lean_io_result_is_ok(result);
    lean_dec(result);
    if (success) lean_io_mark_end_initialization();
    return success;
}
