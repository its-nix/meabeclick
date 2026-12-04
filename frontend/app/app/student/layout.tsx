import "katex/dist/katex.min.css"
import { StudentChatProvider } from "@/lib/family-chat"

export default function StudentLayout({ children }: LayoutProps<"/app/student">) {
  return <StudentChatProvider>{children}</StudentChatProvider>
}
