import type { Metadata } from "next";
import DiscoverClient from "./DiscoverClient";

export const metadata: Metadata = { title: "Discover | MOTR" };

export default function DiscoverPage() {
  return <DiscoverClient />;
}
