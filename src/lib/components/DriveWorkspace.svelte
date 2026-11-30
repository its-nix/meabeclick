<script lang="ts">
  import Icon from '$lib/icons/Icon.svelte';
  import TutorPageHeader from './TutorPageHeader.svelte';
  import type { NativeWorkspace } from '$server/learning-archive.ts';

  let { workspace, isOwner }: { workspace: NativeWorkspace; isOwner: boolean } = $props();

  const folder = (id: string) => `https://drive.google.com/drive/folders/${id}`;
  const groups = $derived([
    {
      title: 'חומרי ההוראה',
      links: [
        { label: 'מצגות', icon: 'slides', href: folder(workspace.presentationsId) },
        { label: 'תרגול לבית', icon: 'homework', href: folder(workspace.homeworkId) },
        { label: 'משחקים ופעילויות', icon: 'games', href: folder(workspace.gamesId) },
        { label: 'הערות למורה', icon: 'edit', href: folder(workspace.notesId) }
      ]
    },
    {
      title: 'תלמידים ותכנון',
      links: [
        { label: 'רישום והתקדמות', icon: 'progress', href: `https://docs.google.com/spreadsheets/d/${workspace.indexId}/edit` },
        { label: 'תיקי התלמידים', icon: 'student', href: folder(workspace.studentsId) },
        { label: 'תבניות', icon: 'subjects', href: folder(workspace.templatesId) },
        { label: 'מדריך למרחב', icon: 'faq', href: `https://docs.google.com/document/d/${workspace.guideId}/edit` }
      ]
    }
  ] as const);
</script>

<main class="workspace-page" id="workspace-content" tabindex="-1" data-native-workspace>
  <TutorPageHeader title="מרחב ההוראה">
    {#snippet actions()}
      {#if isOwner}
        <a class="workspace-button workspace-button-quiet" href="/app/library/connection">ניהול החיבור</a>
      {/if}
      <a class="workspace-button workspace-button-primary" href={folder(workspace.workspaceId)} target="_blank" rel="noopener noreferrer">פתיחת המרחב ב־Drive <span aria-hidden="true">↗</span></a>
    {/snippet}
  </TutorPageHeader>

  {#each groups as group (group.title)}
    <section class="link-group" aria-label={group.title}>
      <h2>{group.title}</h2>
      <ul>
        {#each group.links as link (link.href)}
          <li>
            <a class="workspace-button" href={link.href} target="_blank" rel="noopener noreferrer">
              <Icon name={link.icon} size={18} />{link.label}
            </a>
          </li>
        {/each}
      </ul>
    </section>
  {/each}
</main>

<style>
  .link-group {
    padding-block: 12px;
    border-block-start: 1px solid var(--border);
  }
  h2 { margin: 0; font-size: 1rem; color: var(--text-primary); }
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 8px 0 0;
    padding: 0;
    list-style: none;
  }
</style>
