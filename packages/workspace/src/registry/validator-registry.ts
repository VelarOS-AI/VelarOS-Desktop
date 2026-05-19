import type { ValidateInput, ValidationResult, WorkspaceValidator } from "../types/validation.js";

export class ValidatorRegistry {
  private validators: WorkspaceValidator[] = [];

  public register(validator: WorkspaceValidator): void {
    this.validators.push(validator);
  }

  public listIds(): string[] {
    return this.validators.map((v) => v.id);
  }

  public async validate(input: ValidateInput, ctx: unknown): Promise<ValidationResult> {
    const checks: ValidationResult["checks"] = [];
    const diagnostics: ValidationResult["diagnostics"] = [];
    const toolRequirements: NonNullable<ValidationResult["toolRequirements"]> = [];
    for (const validator of this.validators) {
      if (
        (!input.checks || input.checks.length === 0 || input.checks.includes(validator.id)) &&
        validator.canValidate(input)
      ) {
        const result = await validator.validate(input, ctx);
        checks.push({ id: validator.id, ok: result.ok, diagnostics: result.diagnostics });
        diagnostics.push(...result.diagnostics);
        if (result.toolRequirements?.length) {
          toolRequirements.push(...result.toolRequirements);
        }
      }
    }
    return {
      ok: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
      checks,
      toolRequirements: toolRequirements.length ? toolRequirements : undefined,
    };
  }
}
