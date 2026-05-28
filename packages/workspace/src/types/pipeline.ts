export interface PipelineContext {
  kernel: any;
  phase: string;
}

export interface PipelineStage<I = any, O = any> {
  id: string;
  phase: string;
  order?: number;
  run(input: I, ctx: PipelineContext): Promise<O> | O;
}
