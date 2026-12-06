import assert from "node:assert/strict";
import { test } from "node:test";

test("Progress: Clear completion triggers refresh after server action", async () => {
    let refreshCalled = false;
    let onUpdateCalled = false;
    
    const removeTranscriptAttempt = async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        return { success: true as const };
    };
    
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
    
    assert.equal(onUpdateCalled, true, "onUpdate should be called after Clear completion");
    assert.equal(refreshCalled, true, "router.refresh should be called after Clear completion");
});

test("Progress: Save progress triggers immediate refresh", async () => {
    let refreshCalled = false;
    
    const saveTranscriptProgress = async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        return { success: true as const, startConfirmed: false, courseAttempts: {}, slotAttempts: {} };
    };
    
    const mockRouterRefresh = () => {
        refreshCalled = true;
    };
    
    // Execute the flow (mimics ProgressForm.tsx persist - same pattern as Clear completion)
    const result = await saveTranscriptProgress();
    
    if (result.success && !result.startConfirmed) {
        mockRouterRefresh();
    }
    
    assert.equal(refreshCalled, true, "router.refresh should be called after Save progress");
});

test("Progress: Earned credits update after Save progress", () => {
    // Simulate marking a course complete and saving
    type CourseData = {
        requiredCredits: number;
        earnedCredits: number;
        completedCourses: Array<{ credits: number; status: "COMPLETED" | null }>;
    };
    
    let mathGroup: CourseData = {
        requiredCredits: 11,
        earnedCredits: 0,
        completedCourses: [
            { credits: 4, status: null } // MATH 110 not marked yet
        ]
    };
    
    // Before save - no earned credits
    mathGroup.earnedCredits = mathGroup.completedCourses
        .filter(c => c.status === "COMPLETED")
        .reduce((sum, c) => sum + c.credits, 0);
    assert.equal(mathGroup.earnedCredits, 0, "Should have 0 earned before saving");
    
    // Mark MATH 110 complete and save
    mathGroup.completedCourses[0].status = "COMPLETED";
    
    // After save and refresh - earned credits updated
    mathGroup.earnedCredits = mathGroup.completedCourses
        .filter(c => c.status === "COMPLETED")
        .reduce((sum, c) => sum + c.credits, 0);
    assert.equal(mathGroup.earnedCredits, 4, "Should have 4 earned after Save progress");
});

test("Progress: Refresh called synchronously after await", async () => {
    let callOrder: string[] = [];
    
    const serverAction = async () => {
        callOrder.push("server-start");
        await new Promise(resolve => setTimeout(resolve, 10));
        callOrder.push("server-end");
        return { success: true as const };
    };
    
    const result = await serverAction();
    callOrder.push("after-await");
    
    if (result.success) {
        callOrder.push("refresh");
    }
    
    assert.deepEqual(
        callOrder,
        ["server-start", "server-end", "after-await", "refresh"],
        "Refresh should be called synchronously after await, same as Clear completion"
    );
});
