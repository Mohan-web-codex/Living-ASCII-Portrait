import { Navbar } from "@/components/Navbar";
import { UploadStudio } from "@/components/UploadStudio";

export default function HomePage() {
  return (
    <div className="relative flex min-h-dvh flex-col bg-[#050505] text-white">
      <Navbar />
      <main className="relative z-10 flex flex-1 flex-col justify-center">
        <UploadStudio />
      </main>
    </div>
  );
}
