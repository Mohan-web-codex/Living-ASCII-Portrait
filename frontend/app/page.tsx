import { Navbar } from "@/components/Navbar";
import { UploadStudio } from "@/components/UploadStudio";

export default function HomePage() {
  return (
    <div className="flex min-h-dvh flex-col bg-neutral-50 dark:bg-[#050505]">
      <Navbar />
      <main className="flex flex-1 flex-col justify-center">
        <UploadStudio />
      </main>
    </div>
  );
}
