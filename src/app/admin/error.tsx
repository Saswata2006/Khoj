"use client";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatePanel } from "@/components/ui/state-panel";
export default function AdminError({ reset }: { reset: () => void }) { return <StatePanel role="alert" tone="error" icon={<AlertTriangle className="h-5 w-5" />} title="Admin data unavailable" description="The protected admin view could not be loaded. No private error details were exposed." actions={<Button onClick={reset}>Try again</Button>} />; }
