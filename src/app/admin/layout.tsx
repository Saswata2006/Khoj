import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { AdminShell } from "@/components/admin/AdminShell";
import { AdminPageSkeleton } from "@/components/admin/AdminPageSkeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { isAuthorizationError, requireAdmin } from "@/lib/authorization";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Administration — Khoj", description: "Protected, privacy-minimal Khoj administration workspace." };

async function AdminLayoutContent({ children }: { children: React.ReactNode }) {
  let admin: Awaited<ReturnType<typeof requireAdmin>> | null = null;
  try { admin = await requireAdmin(); } catch (error) { if (isAuthorizationError(error) && error.status === 401) redirect("/login?redirectTo=/admin"); }
  if (!admin) {
    return (
      <div className="flex min-h-screen flex-col bg-background text-foreground"><Navbar /><main className="flex flex-1 items-center justify-center px-4 py-12"><Card className="w-full max-w-md border-[#EF4444]/30"><CardHeader><ShieldAlert className="mb-2 h-8 w-8 text-[#FCA5A5]" /><CardTitle>Administrator access required</CardTitle></CardHeader><CardContent className="space-y-4 text-sm text-[#A1A1AA]"><p>Your current database role does not permit this workspace.</p><Link href="/dashboard" className={cn(buttonVariants({ variant: "accent" }), "w-full")}>Return to dashboard</Link></CardContent></Card></main><Footer /></div>
    );
  }
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground"><Navbar activePath="/admin" initialUser={{ id: admin.id, name: admin.name, email: admin.email, role: admin.role ?? "ADMIN" }} /><main className="flex-1"><AdminShell adminName={admin.name}>{children}</AdminShell></main><Footer /></div>
  );
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<AdminPageSkeleton />}><AdminLayoutContent>{children}</AdminLayoutContent></Suspense>;
}
