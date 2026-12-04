import type {
  CreateMeetingRequest,
  CreateMeetingResponse,
} from "../../../shared/contracts/meeting";

export class ExtensionApiClient {
  private readonly baseUrl: string;
  private readonly sessionId?: string;

  constructor(baseUrl: string, sessionId?: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.sessionId = sessionId;
  }

  private headers(): Record<string, string> {
    return {
      "Content-Type": "application/json",
      ...(this.sessionId ? { "x-voxora-session-id": this.sessionId } : {}),
    };
  }

  async createMeeting(input: CreateMeetingRequest): Promise<CreateMeetingResponse> {
    const response = await fetch(`${this.baseUrl}/api/meetings`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(input),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`Failed to create VOXORA meeting (${response.status}): ${text}`);
    }

    return (await response.json()) as CreateMeetingResponse;
  }

  async retryNotes(meetingId: string): Promise<void> {
    const response = await fetch(
      `${this.baseUrl}/api/meetings/${encodeURIComponent(meetingId)}/notes/retry`,
      {
        method: "POST",
        headers: this.headers(),
      },
    );
    if (!response.ok) {
      throw new Error(`Retry notes failed (${response.status})`);
    }
  }
}
