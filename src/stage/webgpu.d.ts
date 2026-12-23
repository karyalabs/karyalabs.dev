// The parts of WebGPU that TypeScript's own DOM types leave out.
interface GPUCanvasContext {
  configure(to: { device: GPUDevice; format: GPUTextureFormat; alphaMode?: "opaque" | "premultiplied" }): void
  getCurrentTexture(): GPUTexture
}
interface HTMLCanvasElement { getContext(contextId: "webgpu"): GPUCanvasContext | null }
declare const GPUShaderStage: { readonly VERTEX: number; readonly FRAGMENT: number; readonly COMPUTE: number }
declare const GPUBufferUsage: { readonly COPY_SRC: number; readonly COPY_DST: number; readonly INDEX: number; readonly VERTEX: number; readonly UNIFORM: number; readonly STORAGE: number }
declare const GPUTextureUsage: { readonly RENDER_ATTACHMENT: number; readonly TRANSIENT_ATTACHMENT?: number }
