"use client";

import { Button } from "@/components/ui/button";
import { 
    Dialog, 
    DialogContent, 
    DialogDescription, 
    DialogFooter, 
    DialogHeader, 
    DialogTitle 
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { 
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DismissibleAlert } from "@/components/dismissible-alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Trash2, Plus, Search } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { advisorAddCourseToPlan, advisorRemoveCourseFromPlan } from "../actions";

type Course = {
    id: string;
    subject: string;
    number: string;
    title: string;
    credits: number;
    isLab?: boolean;
};

type AdvisorCourseEditorProps = {
    plannedTermId: string;
    studentId: string;
    studentName: string;
    termLabel: string;
    status: string;
    revision: number;
    onPlanCourses: Course[];
    catalogCourses: Course[];
    canEdit: boolean;
};

export function AdvisorCourseEditor({
    plannedTermId,
    studentId,
    studentName,
    termLabel,
    status,
    revision,
    onPlanCourses,
    catalogCourses,
    canEdit,
}: AdvisorCourseEditorProps) {
    const router = useRouter();
    const [addOpen, setAddOpen] = useState(false);
    const [removeOpen, setRemoveOpen] = useState(false);
    const [courseToRemove, setCourseToRemove] = useState<Course | null>(null);
    const [courseSearch, setCourseSearch] = useState("");
    const [pending, startTransition] = useTransition();
    const [alert, setAlert] = useState<{ title: string; description: string } | null>(null);
    const [busy, setBusy] = useState<"add" | "remove" | null>(null);

    const editable = canEdit && (status === "DRAFT" || status === "RETURNED");

    function openRemoveDialog(course: Course) {
        setCourseToRemove(course);
        setRemoveOpen(true);
    }

    function confirmRemove() {
        if (!courseToRemove) return;

        const requestId = crypto.randomUUID();
        setBusy("remove");
        setRemoveOpen(false);

        startTransition(async () => {
            const result = await advisorRemoveCourseFromPlan(
                plannedTermId,
                studentId,
                courseToRemove.id,
                revision,
                requestId,
            );

            setBusy(null);

            if (result.success) {
                toast.success(`${courseToRemove.subject} ${courseToRemove.number} removed`);
                setCourseToRemove(null);
                router.refresh();
            } else {
                if (result.code === "stale") {
                    setAlert({
                        title: "Plan changed",
                        description: "Refresh the plan before making changes.",
                    });
                } else if (result.code === "forbidden") {
                    setAlert({
                        title: "Access denied",
                        description: result.error,
                    });
                } else {
                    setAlert({
                        title: "Could not remove course",
                        description: result.error,
                    });
                }
                toast.error(result.error);
            }
        });
    }

    function handleAddCourse() {
        // In a full implementation, this would open a course search/selector dialog
        // For now, it's a placeholder that shows the structure
        setAlert({
            title: "Add course",
            description: "Course search and selection will be implemented here. Enter a course code in the search field.",
        });
        setAddOpen(true);
    }

    function confirmAdd() {
        // Parse course code from search (e.g., "CST 130", "cst300", "CST  130")
        const normalizedSearch = courseSearch.trim().replace(/\s+/g, " ").toUpperCase();
        const parts = normalizedSearch.split(/\s+/);
        if (parts.length < 2) {
            setAlert({
                title: "Invalid course code",
                description: "Enter a course code like 'CST 130' or 'MATH 110'.",
            });
            return;
        }

        const subject = parts[0];
        const number = parts[1];

        // Search the full catalog (case-insensitive, space-insensitive)
        const matchingCourse = catalogCourses.find(
            c => c.subject.toUpperCase() === subject && c.number.toUpperCase() === number
        );

        if (!matchingCourse) {
            setAlert({
                title: "Course not found",
                description: `Could not find ${subject} ${number}. Make sure the course exists in the catalog.`,
            });
            return;
        }

        const requestId = crypto.randomUUID();
        setBusy("add");
        setAddOpen(false);

        startTransition(async () => {
            const result = await advisorAddCourseToPlan(
                plannedTermId,
                studentId,
                matchingCourse.id,
                [], // No companions for now
                revision,
                requestId,
            );

            setBusy(null);

            if (result.success) {
                toast.success(`${subject} ${number} added`);
                setCourseSearch("");
                router.refresh();
            } else {
                if (result.code === "stale") {
                    setAlert({
                        title: "Plan changed",
                        description: "Refresh the plan before making changes.",
                    });
                    toast.error("Plan changed. Refresh before making changes.");
                } else if (result.code === "forbidden") {
                    setAlert({
                        title: "Access denied",
                        description: result.error,
                    });
                    toast.error(result.error);
                } else if (result.violations && result.violations.length > 0) {
                    // Show specific validation error (T-18: prerequisite, duplicate, etc.)
                    const violation = result.violations[0];
                    setAlert({
                        title: "Cannot add course",
                        description: violation,
                    });
                    toast.error(violation);
                } else {
                    setAlert({
                        title: "Could not add course",
                        description: result.error,
                    });
                    toast.error(result.error);
                }
            }
        });
    }

    if (!editable) {
        return null;
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle>Edit Courses</CardTitle>
                <CardDescription>
                    Add or remove courses from {studentName}'s {termLabel} plan. 
                    Changes follow the same prerequisite rules as student edits.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                <div className="flex gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        onClick={handleAddCourse}
                    >
                        <Plus className="mr-2 h-4 w-4" />
                        {busy === "add" ? "Adding…" : "Add Course"}
                    </Button>
                </div>

                {onPlanCourses.length > 0 && (
                    <div className="space-y-2">
                        <p className="text-sm font-medium">Remove a course:</p>
                        <div className="space-y-1">
                            {onPlanCourses.map((course) => (
                                <div
                                    key={course.id}
                                    className="flex items-center justify-between rounded-lg border p-2"
                                >
                                    <div className="flex-1">
                                        <p className="text-sm font-medium">
                                            {course.subject} {course.number}
                                        </p>
                                        <p className="text-xs text-muted-foreground">
                                            {course.title}
                                        </p>
                                    </div>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        disabled={pending}
                                        onClick={() => openRemoveDialog(course)}
                                    >
                                        <Trash2 className="h-4 w-4" />
                                        <span className="sr-only">Remove {course.subject} {course.number}</span>
                                    </Button>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {alert && (
                    <DismissibleAlert title={alert.title} description={alert.description} />
                )}
            </CardContent>

            {/* Add course dialog */}
            <Dialog open={addOpen} onOpenChange={setAddOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Add Course</DialogTitle>
                        <DialogDescription>
                            Add a course to {studentName}'s {termLabel} plan.
                            The course must meet all prerequisite requirements.
                        </DialogDescription>
                    </DialogHeader>
                    <div>
                        <Label htmlFor="course-search">Course Code</Label>
                        <div className="relative mt-2">
                            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                            <Input
                                id="course-search"
                                className="pl-9"
                                placeholder="e.g., CST 130"
                                value={courseSearch}
                                onChange={(e) => setCourseSearch(e.target.value)}
                                autoFocus
                            />
                        </div>
                        <p className="mt-2 text-sm text-muted-foreground">
                            Enter the subject and number (e.g., CST 130, MATH 110)
                        </p>
                    </div>
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => setAddOpen(false)}
                        >
                            Cancel
                        </Button>
                        <Button type="button" onClick={confirmAdd}>
                            Add Course
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Remove confirmation dialog */}
            <AlertDialog open={removeOpen} onOpenChange={setRemoveOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Remove this course?</AlertDialogTitle>
                        <AlertDialogDescription>
                            {courseToRemove && (
                                <>
                                    Remove {courseToRemove.subject} {courseToRemove.number} from{" "}
                                    {studentName}'s {termLabel} plan. This change will be recorded 
                                    in the plan notes.
                                </>
                            )}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={confirmRemove}>
                            Remove Course
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </Card>
    );
}
