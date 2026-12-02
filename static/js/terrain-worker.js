// Builds rows of terrain in a background thread with its own instance of the
// wasm module, and sends the finished vertex data back to the page.
//
// Messages in:  { module?, cols, rows, angleMin, angleMax, start, end }
//               (`module` is the compiled WebAssembly.Module, sent with the
//               first message only, so the wasm is fetched and compiled once
//               by the page rather than once per worker)
// Messages out: { start, end, data: Float32Array }  (the rows' vertex floats)

const VERTEX_FLOATS = 11;
let wasm = null;
let key = null;

self.onmessage = async ({ data: { module, cols, rows, angleMin, angleMax, start, end } }) => {
  if (!wasm) wasm = (await WebAssembly.instantiate(module, {})).exports;
  const k = `${cols}/${rows}/${angleMin}/${angleMax}`;
  if (key !== k) {
    wasm.scene_init(cols, rows, angleMin, angleMax);
    key = k;
  }
  wasm.scene_build_rows(start, end);

  const offset = start * cols * VERTEX_FLOATS;
  const count = (end - start) * cols * VERTEX_FLOATS;
  // Copy out of wasm memory so the buffer can be transferred without copying again.
  const data = new Float32Array(wasm.memory.buffer, wasm.scene_vertices_ptr() + offset * 4, count).slice();
  self.postMessage({ start, end, data }, [data.buffer]);
};
