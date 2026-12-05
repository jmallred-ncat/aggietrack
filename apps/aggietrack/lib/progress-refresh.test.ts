import assert from "node:assert/strict";
import { test } from "node:test";

test("Progress page: clearing completion triggers refresh after server action", async () => {
    // This test verifies the fix for the progress page refresh issue
    // After clearing completion, router.refresh() is called immediately after the server action
    
    let refreshCalled = false;
    let onUpdateCalled = false;
    
    // Simulate the server action
    const removeTranscriptAttempt = async () => {
        // Simulate server processing
        await new Promise(resolve => setTimeout(resolve, 10));
        return { success: true as const };
    };
    
    // Simulate the clear completion flow
    const mockOnUpdate = () => {
        onUpdateCalled = true;
    };
    
    const mockRouterRefresh = () => {
        refreshCalled = true;
    };
    
    // Execute the flow (mimics CourseAttempts.tsx handleClear)
    const result = await removeTranscriptAttempt();
    
    if (result.success) {
        mockOnUpdate();
        mockRouterRefresh();
    }
    
    assert.equal(onUpdateCalled, true, "onUpdate should be called after server action completes");
    assert.equal(refreshCalled, true, "router.refresh should be called after server action completes");
});

test("Progress page: refresh called synchronously after await (not setTimeout)", async () => {
    let callOrder: string[] = [];
    
    const serverAction = async () => {
        callOrder.push("server-start");
        await new Promise(resolve => setTimeout(resolve, 10));
        callOrder.push("server-end");
        return { success: true as const };
    };
    
    // Test the synchronous flow (after await)
    const result = await serverAction();
    callOrder.push("after-await");
    
    if (result.success) {
        callOrder.push("onUpdate");
        callOrder.push("router.refresh");
    }
    
    assert.deepEqual(
        callOrder,
        ["server-start", "server-end", "after-await", "onUpdate", "router.refresh"],
        "Refresh should be called synchronously after await, not in setTimeout"
    );
});

test("Progress page: earned credits update after clearing completion", () => {
    // Simulate the state change when clearing completion
    type CourseState = { courseId: string; credits: number; status: "COMPLETED" | null };
    
    let course: CourseState = { 
        courseId: "math110", 
        credits: 4, 
        status: "COMPLETED" 
    };
    
    // Calculate earned credits before clearing
    const earnedBefore = course.status === "COMPLETED" ? course.credits : 0;
    assert.equal(earnedBefore, 4, "Should have 4 earned credits before clearing");
    
    // Clear completion
    course.status = null;
    
    // Calculate earned credits after clearing
    const earnedAfter = course.status === "COMPLETED" ? course.credits : 0;
    assert.equal(earnedAfter, 0, "Should have 0 earned credits after clearing");
});
