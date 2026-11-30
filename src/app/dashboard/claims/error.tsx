"use client";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
export default function ClaimsError({ reset }: { reset: () => void }) {
  const router = useRouter();
  return (
    <main className="mx-auto max-w-xl space-y-4 p-8">
      <h1 role="alert">Unable to load ownership claims.</h1>
      <Button
        onClick={() => {
          router.refresh();
          reset();
        }}
      >
        Retry
      </Button>
    </main>
  );
}
