//! BetterCad's `.f3d` decoder (#1051), compiled to WebAssembly and run in a worker.
//!
//! The page copies the file's bytes into memory from `f3d_alloc`, calls `f3d_decode`, then reads two results:
//! the design as JSON (`f3d_json_ptr` / `f3d_json_len`) and the bodies as a STEP file (`f3d_step_ptr` /
//! `f3d_step_len`). BetterCad's own STEP reader makes the exact bodies; the JSON carries the sketches, parameters and
//! timeline that STEP can't. A trap (a panic) leaves the instance unusable, so the worker makes a new one per file.

use std::io::Cursor;

use cadmpeg_codec_f3d::F3dCodec;
use cadmpeg_codec_step::StepCodec;
use cadmpeg_ir::codec::write::{EncodeInput, Encoder};
use cadmpeg_ir::{Codec, DecodeOptions};
use serde_json::{json, Value};

struct Results {
    json: Vec<u8>,
    step: Vec<u8>,
}

static mut RESULTS: Results = Results { json: Vec::new(), step: Vec::new() };

#[allow(static_mut_refs)]
fn results() -> &'static mut Results {
    // SAFETY: WebAssembly here is single threaded and the worker calls one export at a time.
    unsafe { &mut RESULTS }
}

/// Room for `len` bytes of input; `f3d_decode` takes it back.
#[no_mangle]
pub extern "C" fn f3d_alloc(len: usize) -> *mut u8 {
    let mut bytes = Vec::<u8>::with_capacity(len);
    let ptr = bytes.as_mut_ptr();
    std::mem::forget(bytes);
    ptr
}

/// Decode the `.f3d` (or `.f3z`) at `ptr`, `len` bytes from `f3d_alloc`. Returns 0 when it read, 1 when it didn't;
/// either way the JSON says what happened.
///
/// # Safety
/// `ptr` must come from `f3d_alloc(len)` and hold `len` bytes.
#[no_mangle]
pub unsafe extern "C" fn f3d_decode(ptr: *mut u8, len: usize) -> u32 {
    let bytes = Vec::from_raw_parts(ptr, len, len);
    let out = results();
    out.step.clear();
    match decode(bytes) {
        Ok((json, step)) => {
            out.json = json;
            out.step = step;
            0
        }
        Err(message) => {
            out.json = json!({ "error": message }).to_string().into_bytes();
            1
        }
    }
}

fn decode(bytes: Vec<u8>) -> Result<(Vec<u8>, Vec<u8>), String> {
    let decoded = F3dCodec.decode(&mut Cursor::new(bytes), &DecodeOptions::default()).map_err(|e| e.to_string())?;
    let (ir, report, _fidelity) = decoded.into_parts();

    // The bodies as STEP: exact geometry for BetterCad's own reader. A file with only sketches has none.
    let mut step = Vec::new();
    let mut step_error = Value::Null;
    if !ir.geometry.bodies.is_empty() {
        match StepCodec::default().plan(EncodeInput::new(&ir, None)) {
            Ok(plan) => {
                if let Err(e) = plan.write_to(&mut step) {
                    step.clear();
                    step_error = Value::String(e.to_string());
                }
            }
            Err(e) => step_error = Value::String(e.to_string()),
        }
    }

    // The design layer without its stored evaluations, which are most of its size and are only the
    // source's cached results.
    let mut design = ir.design.clone();
    design.evaluations.clear();
    let bodies: Vec<Value> = ir
        .geometry
        .bodies
        .iter()
        .filter_map(|b| serde_json::to_value(b).ok())
        .map(|b| json!({ "id": b.get("id"), "name": b.get("name"), "kind": b.get("kind") }))
        .collect();
    let losses: Vec<Value> = report
        .losses
        .iter()
        .take(500)
        .map(|l| json!({ "severity": format!("{:?}", l.severity), "message": l.message }))
        .collect();

    let out = json!({
        "upAxis": ir.up_axis,
        "design": design,
        "bodies": bodies,
        "products": ir.model.product_definitions,
        "occurrences": ir.model.occurrences,
        "losses": losses,
        "lossCount": report.losses.len(),
        "stepError": step_error,
    });
    Ok((serde_json::to_vec(&out).map_err(|e| e.to_string())?, step))
}

#[no_mangle]
pub extern "C" fn f3d_json_ptr() -> *const u8 {
    results().json.as_ptr()
}

#[no_mangle]
pub extern "C" fn f3d_json_len() -> usize {
    results().json.len()
}

#[no_mangle]
pub extern "C" fn f3d_step_ptr() -> *const u8 {
    results().step.as_ptr()
}

#[no_mangle]
pub extern "C" fn f3d_step_len() -> usize {
    results().step.len()
}
