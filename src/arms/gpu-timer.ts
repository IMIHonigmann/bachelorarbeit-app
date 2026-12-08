export interface GpuTimer {
  begin(): void;
  end(): void;
  resolve(): Promise<number | null>;
}

export function createGlGpuTimer(gl: WebGL2RenderingContext): GpuTimer | null {
  const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  if (!ext) return null;

  let query: WebGLQuery | null = null;

  return {
    begin() {
      query = gl.createQuery();
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
    },
    end() {
      gl.endQuery(ext.TIME_ELAPSED_EXT);
    },
    resolve() {
      const q = query;
      if (!q) return Promise.resolve(null);
      return new Promise((resolvePromise) => {
        const poll = () => {
          const available = gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE);
          const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
          if (!available && !disjoint) {
            requestAnimationFrame(poll);
            return;
          }
          const ns = available ? gl.getQueryParameter(q, gl.QUERY_RESULT) : 0;
          gl.deleteQuery(q);
          resolvePromise(disjoint ? null : ns / 1e6);
        };
        requestAnimationFrame(poll);
      });
    },
  };
}
