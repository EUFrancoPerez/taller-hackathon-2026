import { redirect } from "next/navigation";

/** The execution board now lives in Work Orders (Board tab). */
export default async function ProjectExecution({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  redirect(`/projects/${slug}/work-orders`);
}
