import LoginDialog from "@/components/auth/LoginDialog";
import RegisterDialog from "@/components/auth/RegisterDialog";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { auth } from "@/lib/auth";
import { homePathForRole } from "@/lib/roles";
import { UserIcon } from "@phosphor-icons/react/dist/ssr";
import { headers } from "next/headers";
import Link from "next/link";

const navigation = [
    { href: "/about", label: "About" },
    { href: "/features", label: "Features" },
]

export default async function PublicLayout({ children }: { children: React.ReactNode }) {
    const session = await auth.api.getSession({
        headers: await headers(),
    });


    return <div className="min-h-svh xl:pt-6 flex flex-col flex-1 w-full bg-background">
        <header className="flex items-center justify-between px-4 py-2 max-w-7xl mx-auto w-full not-typeset">
            <Link href="/">
                <h1 className="text-2xl font-bold">AggieTrack</h1>
            </Link>
            <nav className="flex items-center gap-4">
                <ul className="flex items-center gap-4">
                    {navigation.map((item) => (
                        <li key={item.href}>
                            <Link href={item.href}>{item.label}</Link>
                        </li>
                    ))}
                </ul>
                {session ?
                    (
                        <Button nativeButton={false} size="sm" render={<Link href={homePathForRole(session.user.role)} />}>
                            <UserIcon weight="fill" />
                            Dashboard
                        </Button>
                    ) : (
                        <ButtonGroup>
                            <LoginDialog />
                            <RegisterDialog />
                        </ButtonGroup>
                    )}
            </nav>
        </header>
        <main className="flex flex-1 w-full max-w-7xl mx-auto flex-col px-4 py-2 pb-16">
            {children}
        </main>
        <footer className="border-t py-4 not-typeset">
            <div className="flex flex-col md:flex-row md:items-center justify-center md:gap-4 container mx-auto w-full text-sm px-4">
                <span className="text-muted-foreground px-3 py-2 min-w-[24px] min-h-[24px] inline-block">Privacy Policy</span>
                <span className="text-muted-foreground px-3 py-2 min-w-[24px] min-h-[24px] inline-block">Terms of Service</span>
                <span className="text-muted-foreground px-3 py-2 min-w-[24px] min-h-[24px] inline-block">Contact</span>
            </div>
            <p className="text-center text-sm text-muted-foreground mt-4">© {new Date().getFullYear()} AggieTrack. All rights reserved.</p>
        </footer>
    </div>;
}