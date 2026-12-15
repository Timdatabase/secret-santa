import { Suspense } from "react";
import SecretSantaApp from "@/components/SecretSantaApp";

export default function Home() {
  return (
    <Suspense fallback={<div className="boot-screen" aria-label="Loading Secret Santa" />}>
      <SecretSantaApp />
    </Suspense>
  );
}
