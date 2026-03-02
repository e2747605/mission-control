import { WorkspaceView } from '@/components/WorkspaceView';

export default async function WorkspaceSectionPage({
  params,
}: {
  params: Promise<{ slug: string; section: string }>;
}) {
  const { slug, section } = await params;
  return <WorkspaceView slug={slug} section={section} />;
}
