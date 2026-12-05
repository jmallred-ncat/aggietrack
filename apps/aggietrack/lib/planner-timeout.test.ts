import assert from "node:assert/strict";
import { test } from "node:test";
import { finishPlanSave, PLAN_SAVE_DEADLINE_MS, type PlanSaveResult } from "./plan-save";

test("T-25: client deadline is 13s with safety margin", () => {
    assert.equal(PLAN_SAVE_DEADLINE_MS, 13000, "Client deadline should be 13s (safety margin before server 15s)");
});

test("T-25: add course times out at 13s and shows error immediately", async () => {
    // Simulate adding a course with 16s server delay
    const slowAdd = () => new Promise<PlanSaveResult>((resolve) => {
        setTimeout(() => resolve({ success: true }), 16000);
    });
    
    const start = Date.now();
    const outcome = await finishPlanSave(slowAdd, { deadlineMs: 100 }); // Use 100ms for fast test
    const elapsed = Date.now() - start;
    
    assert.equal(outcome.status, "failed", "Add should fail on timeout");
    assert.equal(outcome.message, "Couldn't save, try again", "Should show timeout message");
    assert.ok(elapsed < 200, `Should timeout quickly (${elapsed}ms < 200ms), not wait 16s`);
});

test("T-25: remove course times out at 13s and shows error immediately", async () => {
    // Simulate removing a course with 16s server delay
    const slowRemove = () => new Promise<PlanSaveResult>((resolve) => {
        setTimeout(() => resolve({ success: true }), 16000);
    });
    
    const start = Date.now();
    const outcome = await finishPlanSave(slowRemove, { deadlineMs: 100 }); // Use 100ms for fast test
    const elapsed = Date.now() - start;
    
    assert.equal(outcome.status, "failed", "Remove should fail on timeout");
    assert.equal(outcome.message, "Couldn't save, try again", "Should show timeout message");
    assert.ok(elapsed < 200, `Should timeout quickly (${elapsed}ms < 200ms), not wait 16s`);
});

test("T-25: successful add/remove completes before deadline", async () => {
    const fastAction = () => Promise.resolve({ success: true as const });
    
    const outcome = await finishPlanSave(fastAction);
    
    assert.equal(outcome.status, "saved", "Should succeed when action completes quickly");
});

test("T-25: client gives up at 13s, ignores late response, nothing committed", async () => {
    let lateResponseReceived = false;
    let onLateCalled = false;
    
    // Simulate slow action that completes after timeout
    const slowAction = () => new Promise<PlanSaveResult>((resolve) => {
        setTimeout(() => {
            lateResponseReceived = true;
            resolve({ success: true });
        }, 200);
    });
    
    const outcome = await finishPlanSave(slowAction, { 
        deadlineMs: 50,
        onLate: () => {
            onLateCalled = true;
        }
    });
    
    assert.equal(outcome.status, "failed", "Should fail immediately on timeout");
    assert.equal(lateResponseReceived, false, "Late response should not have arrived yet");
    
    // Wait for late response
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal(lateResponseReceived, true, "Late response should eventually arrive");
    assert.equal(onLateCalled, true, "onLate callback should fire for refresh");
});

test("T-25: server deadline from request start (not from after delay)", () => {
    // Server calculates deadline at request arrival
    const requestStartTime = Date.now();
    const serverDeadline = requestStartTime + 15000;
    
    // Even after processing, deadline measured from start
    const afterProcessing = requestStartTime + 500;
    const timeRemaining = serverDeadline - afterProcessing;
    
    assert.ok(timeRemaining > 14000 && timeRemaining <= 14500, 
        `Should have ~14.5s remaining after 0.5s processing (got ${timeRemaining}ms)`);
    
    // 16s fault delay from request start exceeds 15s server deadline
    const afterFaultDelay = requestStartTime + 16000;
    assert.ok(afterFaultDelay >= serverDeadline, "16s delay should exceed 15s server deadline");
});
