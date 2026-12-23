//! BetterCad's `.f3d` decoder (#1051), compiled to WebAssembly and run in a worker.
//!
//! The page copies the file's bytes into memory from `f3d_alloc`, calls `f3d_decode`, then reads two results:
//! the design as JSON (`f3d_json_ptr` / `f3d_json_len`) and the bodies as a STEP file (`f3d_step_ptr` /
//! `f3d_step_len`). BetterCad's own STEP reader makes the exact bodies; the JSON carries the sketches, parameters and
//! timeline that STEP can't. A trap (a panic) leaves the instance unusable, so the worker makes a new one per file.

use std::io::Cursor;

use cadmpeg_codec_f3d::F3dCodec;
use cadmpeg_codec_step::StepCodec;
use cadmpeg_core::decode::{DecodeArena, DecodeContext};
use cadmpeg_ir::codec::write::{EncodeInput, Encoder};
use cadmpeg_ir::codec::ContentDigest;
use cadmpeg_ir::{Codec, DecodeOptions};
use serde_json::{json, Value};

struct Results {
    json: Vec<u8>,
    step: Vec<u8>,
    /// What a panic said, and where, kept by the panic hook: the instance traps right after, but its memory can
    /// still be read, so the page can say why instead of "unreachable".
    panic: Vec<u8>,
}

static mut RESULTS: Results = Results {
    json: Vec::new(),
    step: Vec::new(),
    panic: Vec::new(),
};

fn keep_panics() {
    std::panic::set_hook(Box::new(|info| {
        let message = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_default();
        let place = info
            .location()
            .map(|l| format!(" ({}:{})", l.file(), l.line()))
            .unwrap_or_default();
        results().panic = format!("{message}{place}").into_bytes();
    }));
}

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
    f3d_decode_with(ptr, len, 0)
}

/// As `f3d_decode`, with `flags`: 1 leaves the bodies out (no STEP), for a second try when writing them panicked.
///
/// # Safety
/// As `f3d_decode`.
#[no_mangle]
pub unsafe extern "C" fn f3d_decode_with(ptr: *mut u8, len: usize, flags: u32) -> u32 {
    keep_panics();
    let bytes = Vec::from_raw_parts(ptr, len, len);
    let out = results();
    out.step.clear();
    out.panic.clear();
    match decode(bytes, flags & 1 == 0) {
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

fn decode(bytes: Vec<u8>, with_bodies: bool) -> Result<(Vec<u8>, Vec<u8>), String> {
    // As `Codec::decode`, but without the content digest, which BetterCad never reads: on a big design cadmpeg hashes
    // it on a thread of its own, and WebAssembly here has no threads (Moon Buggy Wheel stopped with "failed to spawn
    // thread").
    let options = DecodeOptions::default();
    let arena = DecodeArena::new();
    let mut reader = Cursor::new(bytes);
    let (ctx, root) =
        DecodeContext::read_root(&mut reader, &arena, &options.policy, options.demand)
            .map_err(|e| e.to_string())?;
    let decoded =
        F3dCodec.decode_with_context(&ctx, root, &options.strictness, ContentDigest::Omit);
    ctx.finish_session().map_err(|e| e.to_string())?;
    let decoded = decoded.map_err(|e| e.to_string())?;
    let (ir, report, _fidelity) = decoded.into_parts();

    // The bodies as STEP: exact geometry for BetterCad's own reader. A file with only sketches has none.
    let mut step = Vec::new();
    let mut step_error = Value::Null;
    if with_bodies && !ir.geometry.bodies.is_empty() {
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

    // Mesh bodies (an STL brought into Fusion, say) have no B-rep, so no STEP: their triangles go across as they are,
    // flat, for BetterCad to bring in as meshes.
    let meshes: Vec<Value> = ir
        .model
        .tessellations
        .iter()
        .filter_map(|t| serde_json::to_value(t).ok())
        .filter_map(|t| mesh_of(&t))
        .collect();

    let out = json!({
        "meshes": meshes,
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

#[no_mangle]
pub extern "C" fn f3d_panic_ptr() -> *const u8 {
    results().panic.as_ptr()
}

#[no_mangle]
pub extern "C" fn f3d_panic_len() -> usize {
    results().panic.len()
}

/// A tessellation as `{ id, of, positions, triangles }`: x, y, z per vertex and three vertex numbers per triangle.
fn mesh_of(t: &Value) -> Option<Value> {
    let mesh = t.get("mesh")?;
    let vertices = mesh.get("vertices")?.as_array()?;
    let mut positions = Vec::with_capacity(vertices.len() * 3);
    for v in vertices {
        for k in ["x", "y", "z"] {
            positions.push(v.get(k)?.as_f64()?);
        }
    }
    let mut corners = Vec::new();
    for tri in mesh.get("triangles")?.as_array()? {
        let c = tri.get("corners")?.as_array()?;
        if c.len() != 3 {
            return None;
        }
        for i in c {
            corners.push(i.as_u64()?);
        }
    }
    Some(
        json!({ "id": t.get("id"), "of": t.get("of"), "positions": positions, "triangles": corners }),
    )
}
