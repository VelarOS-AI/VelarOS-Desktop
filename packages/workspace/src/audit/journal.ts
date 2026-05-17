import { id } from "../utils/id.js";

export interface AuditEvent {
  id: string;
  timestamp: number;
  actor: "agent" | "user" | "system" | "validator" | "plugin";
  action: string;
  inputSummary?: string;
  outputSummary?: string;
  path?: string;
  targetId?: string;
  transactionId?: string;
  oldRevision?: string;
  newRevision?: string;
  permissionDecision?: "allow" | "deny" | "ask";
  risk?: "low" | "medium" | "high";
  metadata?: Record<string, unknown>;
}

export class AuditJournal {
  private events: AuditEvent[] = [];

  public record(event: Omit<AuditEvent, "id" | "timestamp">): AuditEvent {
    const full: AuditEvent = { id: id("evt"), timestamp: Date.now(), ...event };
    this.events.push(full);
    return full;
  }

  public list(): AuditEvent[] {
    return [...this.events];
  }

  public toJSONL(): string {
    return this.events.map((event) => JSON.stringify(event)).join("\n");
  }
}
