import Link from "next/link";
import { SearchX } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { buttonVariants } from "@/components/ui/button";

export default function LostFoundNotFound() {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <Navbar activePath="/lost-found" />
      <main className="flex-1 flex items-center justify-center px-4 py-16">
        <div className="w-full max-w-md rounded-2xl border border-[#27272A] bg-[#111113] p-8 text-center surface-specular space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#27272A] bg-[#18181B] text-[#FBBF24]">
            <SearchX className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="font-heading text-xl font-semibold text-[#FAFAFA]">
            Lost &amp; Found post not found
          </h1>
          <p className="text-sm text-[#A1A1AA]">
            This post may have been removed or is no longer publicly available.
          </p>
          <div className="flex justify-center gap-2.5 pt-2">
            <Link
              href="/lost-found"
              className={buttonVariants({ variant: "accent", size: "sm" })}
            >
              Browse Lost &amp; Found
            </Link>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
