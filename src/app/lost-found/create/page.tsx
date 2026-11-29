import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/authorization";
import {
  buildLostFoundLoginHref,
  parseLostFoundTypeParam,
} from "@/lib/lost-found-ui";
import { Footer } from "@/components/layout/Footer";
import { Navbar } from "@/components/layout/Navbar";
import { LostFoundPostForm } from "@/components/lost-found/LostFoundPostForm";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = {
  title: "Report Lost or Found Item — Khoj",
  description:
    "Publish a Lost or Found post on Khoj with public landmark details and optional sanitized photos.",
};

interface CreateLostFoundPageProps {
  searchParams: Promise<{ type?: string | string[] }>;
}

export async function CreateLostFoundContent({
  searchParams,
}: CreateLostFoundPageProps) {
  const [user, params] = await Promise.all([getCurrentUser(), searchParams]);
  const requestedType = parseLostFoundTypeParam(params?.type);

  if (!user) {
    const target = requestedType
      ? `/lost-found/create?type=${requestedType}`
      : "/lost-found/create";
    redirect(buildLostFoundLoginHref(target));
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <Navbar
        activePath="/lost-found/create"
        initialUser={{
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role ?? undefined,
        }}
      />

      <main className="flex-1 mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
        <LostFoundPostForm mode="create" initialType={requestedType ?? "LOST"} />
      </main>

      <Footer />
    </div>
  );
}

function CreateLostFoundSkeleton() {
  return (
    <div className="min-h-screen bg-background p-6 sm:p-10 max-w-6xl mx-auto space-y-6">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-24 w-full rounded-2xl" />
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Skeleton className="lg:col-span-7 h-[480px] rounded-2xl" />
        <Skeleton className="lg:col-span-5 h-80 rounded-2xl" />
      </div>
    </div>
  );
}

export default function CreateLostFoundPage(props: CreateLostFoundPageProps) {
  return (
    <Suspense fallback={<CreateLostFoundSkeleton />}>
      <CreateLostFoundContent {...props} />
    </Suspense>
  );
}
