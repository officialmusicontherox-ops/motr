import type { Metadata } from "next";
import ScreenCheck from "./ScreenCheck";

export const metadata: Metadata = { title: "Screen check | MOTR", robots: { index: false, follow: false } };

/** Hidden page: the screen sizes the phone reports, to debug the gap under the tab bar. */
export default function Page() {
  return <ScreenCheck />;
}
