import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Lock, SearchX, ShieldAlert } from "lucide-react";
import { getCurrentUser } from "@/lib/authorization";
import { buildLostFoundLoginHref } from "@/lib/lost-found-ui";
import { getOwnedLostFoundPostForEdit } from "@/lib/services/lost-found";
import { Footer } from "@/components/layout/Footer";
import { Navbar } from "@/components/layout/Navbar";
import { LostFoundPostForm } from "@/components/lost-found/LostFoundPostForm";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Edit Lost & Found Post — Khoj",
  description:
    "Update your active Lost & Found post details and sanitized photos.",
};

interface EditLostFoundPageProps {
  params: Promise<{ id: string }>;
}

function EditUnavailableView({
  user,
  variant,
  title,
  description,
}: {
  user: {
    id: string;
    name?: string | null;
    email: string;
    role?: string | null;
  };
  variant: "not_found" | "forbidden" | "not_editable";
  title: string;
  description: string;
}) {
  const Icon =
    variant === "forbidden"
      ? ShieldAlert
      : variant === "not_editable"
        ? Lock
        : SearchX;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <Navbar
        initialUser={{
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role ?? undefined,
        }}
      />

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <Card
          className={cn(
            "w-full max-w-md bg-[#111113] py-6",
            variant === "forbidden" ? "border-[#EF4444]/30" : "border-[#27272A]"
          )}
        >
          <CardHeader className="px-6 space-y-2.5">
            <div
              className={cn(
                "flex h-10 w-10 items-center justify-center rounded-xl border",
                variant === "forbidden"
                  ? "border-[#EF4444]/30 bg-[#EF4444]/15 text-[#FCA5A5]"
                  : "border-[#27272A] bg-[#18181B] text-[#FAFAFA]"
              )}
            >
              <Icon className="h-5 w-5" />
            </div>
            <CardTitle className="text-xl font-semibold">{title}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </CardHeader>
          <CardContent className="px-6 flex flex-col sm:flex-row gap-2.5">
            <Link
              href="/dashboard/lost-found"
              className={cn(
                buttonVariants({ variant: "accent", size: "sm" }),
                "flex-1"
              )}
            >
              My Lost &amp; Found
            </Link>
            <Link
              href="/lost-found"
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "flex-1"
              )}
            >
              Browse Board
            </Link>
          </CardContent>
        </Card>
      </main>

      <Footer />
    </div>
  );
}

export async function EditLostFoundContent({ params }: EditLostFoundPageProps) {
  const [{ id }, user] = await Promise.all([params, getCurrentUser()]);

  if (!user) {
    redirect(buildLostFoundLoginHref(`/lost-found/${id}/edit`));
  }

  const check = await getOwnedLostFoundPostForEdit(id, user.id);

  if (check.status === "not_found") {
    return (
      <EditUnavailableView
        user={{
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role ?? undefined,
        }}
        variant="not_found"
        title="Lost & Found post not found"
        description="The requested post does not exist or is not a Lost & Found item."
      />
    );
  }

  if (check.status === "forbidden") {
    return (
      <EditUnavailableView
        user={{
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role ?? undefined,
        }}
        variant="forbidden"
        title="Permission denied"
        description="Only the post owner can edit details or modify photos on this post."
      />
    );
  }

  if (check.status === "not_editable") {
    return (
      <EditUnavailableView
        user={{
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role ?? undefined,
        }}
        variant="not_editable"
        title="Post editing locked"
        description={`Posts marked ${check.postStatus.toLowerCase()} cannot be edited or receive new image uploads.`}
      />
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <Navbar
        activePath="/lost-found"
        initialUser={{
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role ?? undefined,
        }}
      />

      <main className="flex-1 mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
        <LostFoundPostForm mode="edit" initialPost={check.post} />
      </main>

      <Footer />
    </div>
  );
}

function EditLostFoundSkeleton() {
  return (
    <div className="min-h-screen bg-background p-6 sm:p-10 max-w-6xl mx-auto space-y-6">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-[460px] w-full rounded-2xl" />
    </div>
  );
}

export default function EditLostFoundPage(props: EditLostFoundPageProps) {
  return (
    <Suspense fallback={<EditLostFoundSkeleton />}>
      <EditLostFoundContent {...props} />
    </Suspense>
  );
}
