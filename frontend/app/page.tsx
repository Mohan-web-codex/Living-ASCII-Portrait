import { Navbar } from "@/components/Navbar";
import { UploadStudio } from "@/components/UploadStudio";

export default function HomePage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <Navbar />
      <main className="flex-1">
        <UploadStudio />
      </main>
    </div>
  );
}
