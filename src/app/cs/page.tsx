import { permanentRedirect } from "next/navigation";

/** Old address of the Customer service desk (bookmarks, phone home screens). */
export default function OldCsPage() {
  permanentRedirect("/customerservice");
}
