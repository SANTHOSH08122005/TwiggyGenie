import { authenticateRequest } from "@/server/auth/context";
import { handleRouteError } from "@/server/http";
import { trackOrder } from "@/server/services/order.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TERMINAL_STATUSES = new Set(["DELIVERED", "CANCELLED"]);
const POLL_INTERVAL_MS = 2000;
const MAX_STREAM_MS = 5 * 60 * 1000;

/**
 * Server-Sent Events (SSE) endpoint pushing deterministic live order status
 * updates for an authenticated user's order. Closes cleanly on DELIVERED,
 * CANCELLED, client abort, or stream timeout.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateRequest(request);
    const { id } = await context.params;

    // Verify ownership before opening stream (404 ORDER_NOT_FOUND for wrong user)
    const initial = await trackOrder(auth.user, id);

    const encoder = new TextEncoder();
    let timer: ReturnType<typeof setInterval> | null = null;
    let closed = false;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let lastStatus = initial.status;
        const startedAt = Date.now();

        const send = (chunk: string) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            closed = true;
          }
        };

        const cleanup = () => {
          if (timer) {
            clearInterval(timer);
            timer = null;
          }
          if (!closed) {
            closed = true;
            try {
              controller.close();
            } catch {
              // already closed
            }
          }
        };

        request.signal.addEventListener("abort", cleanup, { once: true });

        send(`event: status\ndata: ${JSON.stringify(initial)}\n\n`);

        if (TERMINAL_STATUSES.has(initial.status)) {
          cleanup();
          return;
        }

        timer = setInterval(async () => {
          if (closed) {
            cleanup();
            return;
          }
          if (Date.now() - startedAt > MAX_STREAM_MS) {
            send(": stream-timeout\n\n");
            cleanup();
            return;
          }
          try {
            const current = await trackOrder(auth.user, id);
            if (current.status !== lastStatus) {
              lastStatus = current.status;
              send(`event: status\ndata: ${JSON.stringify(current)}\n\n`);
            } else {
              send(": keep-alive\n\n");
            }
            if (TERMINAL_STATUSES.has(current.status)) {
              cleanup();
            }
          } catch {
            cleanup();
          }
        }, POLL_INTERVAL_MS);
      },
      cancel() {
        if (timer) {
          clearInterval(timer);
          timer = null;
        }
        closed = true;
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
