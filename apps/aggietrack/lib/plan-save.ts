import { isPairViolation } from "./plan-rules";

/** Client deadline for a planner add or remove. Set to 13s to give safety margin before server 15s deadline. */
export const PLAN_SAVE_DEADLINE_MS = 13_000;

export const PLAN_SAVE_FAILED = "Couldn't save, try again";

export class PlanSaveTimeout extends Error {
    constructor() {
        super(PLAN_SAVE_FAILED);
        this.name = "PlanSaveTimeout";
    }
}

export function withPlanSaveDeadline<T>(work: Promise<T>, ms = PLAN_SAVE_DEADLINE_MS): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new PlanSaveTimeout()), ms);
        work.then(
            (value) => {
                clearTimeout(timer);
                resolve(value);
            },
            (error) => {
                clearTimeout(timer);
                reject(error);
            },
        );
    });
}

/** Pair sentences use a sonner toast. Other rule sentences stay on the alert. */
export function announcePlanViolations(messages: readonly string[]) {
    return {
        sonner: messages.filter((message) => isPairViolation(message)),
        alert: messages.filter((message) => !isPairViolation(message)),
    };
}

export type PlanSaveResult = {
    success: boolean;
    error?: string;
    violations?: string[];
};

export type FinishedPlanSave<T extends PlanSaveResult> =
    | { status: "saved"; result: T }
    | { status: "violations"; violations: string[] }
    | { status: "failed"; message: string; sonner: boolean; refresh: true };

/**
 * Race an add or remove against the client deadline. The client gives up at 15s,
 * rolls back optimistic UI, and ignores late responses.
 * A late response still calls onLate so a commit that lands after the deadline can refresh the screen.
 */
export async function finishPlanSave<T extends PlanSaveResult>(
    action: () => Promise<T>,
    options?: { deadlineMs?: number; onLate?: () => void },
): Promise<FinishedPlanSave<T>> {
    const deadlineMs = options?.deadlineMs ?? PLAN_SAVE_DEADLINE_MS;
    const pending = action();
    
    // Race the action against the deadline
    const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new PlanSaveTimeout()), deadlineMs);
    });
    
    try {
        const result = await Promise.race([pending, timeoutPromise]);
        if (!result.success) {
            if (result.violations && result.violations.length > 0) {
                return { status: "violations", violations: result.violations };
            }
            const message = result.error?.trim() ? result.error : PLAN_SAVE_FAILED;
            return {
                status: "failed",
                message,
                sonner: message === PLAN_SAVE_FAILED,
                refresh: true,
            };
        }
        return { status: "saved", result };
    } catch (error) {
        if (error instanceof PlanSaveTimeout) {
            // Client timed out - ignore late response but refresh if it arrives
            void pending.then(
                () => options?.onLate?.(),
                () => options?.onLate?.(),
            );
        }
        return { status: "failed", message: PLAN_SAVE_FAILED, sonner: true, refresh: true };
    }
}
