export interface PipelineContext {
  kernel: unknown;
  phase: string;
}

export interface PipelineStage<I = unknown, O = unknown> {
  id: string;
  phase: string;
  order?: number;
  run(input: I, ctx: PipelineContext): Promise<O> | O;
}
