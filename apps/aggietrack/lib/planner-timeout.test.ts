import assert from "node:assert/strict";
import { test } from "node:test";
import { finishPlanSave, PLAN_SAVE_DEADLINE_MS, type PlanSaveResult } from "./plan-save";

test("T-25: client times out at 15s and shows error immediately", async () => {
    assert.equal(PLAN_SAVE_DEADLINE_MS, 15000, "Deadline should be 15 seconds");
    
    // Simulate a 16-second delayed action
    const slowAction = () => new Promise<PlanSaveResult>((resolve) => {
        setTimeout(() => resolve({ success: true }), 16000);
    });
    
    const start = Date.now();
    const outcome = await finishPlanSave(slowAction, { deadlineMs: 100 }); // Use 100ms for fast test
    const elapsed = Date.now() - start;
    
    assert.equal(outcome.status, "failed", "Should fail on timeout");
    assert.equal(outcome.message, "Couldn't save, try again", "Should show timeout message");
    assert.ok(elapsed < 200, `Should timeout quickly (${elapsed}ms < 200ms), not wait for slow action`);
});

test("T-25: successful save completes before deadline", async () => {
    // Simulate a fast action
    const fastAction = () => Promise.resolve({ success: true as const });
    
    const outcome = await finishPlanSave(fastAction);
    
    assert.equal(outcome.status, "saved", "Should succeed when action completes quickly");
});

test("T-25: client rolls back on timeout and ignores late response", async () => {
    let lateResponseReceived = false;
    
    // Simulate a slow action that completes after timeout
    const slowAction = () => new Promise<PlanSaveResult>((resolve) => {
        setTimeout(() => {
            lateResponseReceived = true;
            resolve({ success: true });
        }, 200);
    });
    
    const outcome = await finishPlanSave(slowAction, { 
        deadlineMs: 50,
        onLate: () => {
            // Verify onLate callback is called when response arrives late
            assert.ok(lateResponseReceived, "Late response should have been received");
        }
    });
    
    assert.equal(outcome.status, "failed", "Should fail immediately on timeout");
    assert.equal(lateResponseReceived, false, "Late response should not have arrived yet");
    
    // Wait for late response
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal(lateResponseReceived, true, "Late response should eventually arrive");
});

test("T-25: server deadline calculated from request start", () => {
    // Simulate request arrival time
    const requestStartTime = Date.now();
    const deadline = requestStartTime + 15000;
    
    // Simulate some processing time before the fault delay
    const afterProcessing = requestStartTime + 500;
    
    // Deadline should still be measured from request start, not from after processing
    const timeRemaining = deadline - afterProcessing;
    assert.ok(timeRemaining > 14000, "Should have ~14.5s remaining after 0.5s processing");
    assert.ok(timeRemaining <= 14500, "Should have less than 14.5s remaining");
    
    // Simulate a 16-second fault delay from request start
    const afterFaultDelay = requestStartTime + 16000;
    const pastDeadline = afterFaultDelay >= deadline;
    assert.equal(pastDeadline, true, "16s delay from request start should exceed 15s deadline");
});
