import { Demo } from "../demo/Demo";
import { TopBar } from "./Home";

export default function DemoPage() {
  return (
    <div className="min-h-dvh bg-spruce text-white">
      <TopBar />
      <main className="mx-auto max-w-[100rem] px-4 pb-10 md:px-8">
        <h1 className="sr-only">Demo</h1>
        <Demo tall />
      </main>
    </div>
  );
}
