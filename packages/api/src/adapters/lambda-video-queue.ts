import { InvokeCommand, type LambdaClient } from "@aws-sdk/client-lambda";
import type { MediaItem, VideoConversionQueue } from "../services/ports";

/**
 * Starts the converter function asynchronously (it runs for minutes; nobody
 * waits). The event names the family, so the result lands in its storage.
 */
export class LambdaVideoQueue implements VideoConversionQueue {
  constructor(
    private readonly client: Pick<LambdaClient, "send">,
    private readonly functionName: string,
    private readonly familyId: string,
  ) {}

  async start(item: MediaItem): Promise<void> {
    const out = await this.client.send(
      new InvokeCommand({
        FunctionName: this.functionName,
        InvocationType: "Event",
        Payload: new TextEncoder().encode(JSON.stringify({ ...item, familyId: this.familyId })),
      }),
    );
    if (out.StatusCode !== 202) throw new Error(`converter not started: ${out.StatusCode}`);
  }
}
