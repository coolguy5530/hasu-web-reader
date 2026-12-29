//! The MagicaCloth 2 solver for src/engine/clothWasm.ts: the cloth's C ABI (`cloth_*`, cloth.rs) and the two
//! allocator calls the TS side uses to pass buffers in.

use std::alloc::{Layout, alloc, dealloc};

pub mod cloth;

const WASM_ALIGN: usize = 8;

/// Allocates an 8-byte aligned buffer in WASM linear memory.
#[unsafe(no_mangle)]
pub extern "C" fn wasm_alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return std::ptr::null_mut();
    }
    match Layout::from_size_align(len, WASM_ALIGN) {
        Ok(layout) => unsafe { alloc(layout) },
        Err(_) => std::ptr::null_mut(),
    }
}

/// Frees a buffer allocated by `wasm_alloc`.
#[unsafe(no_mangle)]
pub extern "C" fn wasm_dealloc(ptr: *mut u8, len: usize) {
    if len == 0 || ptr.is_null() {
        return;
    }
    if let Ok(layout) = Layout::from_size_align(len, WASM_ALIGN) {
        unsafe { dealloc(ptr, layout) };
    }
}
