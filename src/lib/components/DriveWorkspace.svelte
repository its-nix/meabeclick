<script lang="ts">
  import TutorPageHeader from './TutorPageHeader.svelte';
  import CentralDriveCard from './CentralDriveCard.svelte';
  import type { NativeWorkspace } from '$server/learning-archive.ts';
  import type { centralSyncController } from '$server/central-drive/sync.ts';

  let { workspace, centralDrive }: {
    workspace: NativeWorkspace;
    centralDrive: ReturnType<ReturnType<typeof centralSyncController>['view']>;
  } = $props();

  const folder = (id: string) => `https://drive.google.com/drive/folders/${id}`;
  const groups = $derived([
    {
      title: 'חומרי ההוראה',
      links: [
        { label: 'מצגות', href: folder(workspace.presentationsId) },
        { label: 'תרגול לבית', href: folder(workspace.homeworkId) },
        { label: 'משחקים ופעילויות', href: folder(workspace.gamesId) },
        { label: 'הערות למורה', href: folder(workspace.notesId) }
      ]
    },
    {
      title: 'תלמידים ותכנון',
      links: [
        { label: 'רישום והתקדמות', href: `https://docs.google.com/spreadsheets/d/${workspace.indexId}/edit` },
        { label: 'תיקי התלמידים', href: folder(workspace.studentsId) },
        { label: 'תבניות', href: folder(workspace.templatesId) },
        { label: 'מדריך למרחב', href: `https://docs.google.com/document/d/${workspace.guideId}/edit` }
      ]
    }
  ]);
</script>

<main class="workspace-page" id="workspace-content" tabindex="-1" data-native-workspace>
  <TutorPageHeader title="מרחב ההוראה">
    {#snippet actions()}
      <a class="workspace-button workspace-button-quiet" href="/app/library/connection">ניהול החיבור</a>
      <a class="workspace-button workspace-button-primary" href={folder(workspace.workspaceId)} target="_blank" rel="noopener noreferrer">פתיחת המרחב ב־Drive <span aria-hidden="true">↗</span></a>
    {/snippet}
  </TutorPageHeader>

  {#each groups as group (group.title)}
    <section class="link-group" aria-label={group.title}>
      <h2>{group.title}</h2>
      <ul>
        {#each group.links as link (link.href)}
          <li><a href={link.href} target="_blank" rel="noopener noreferrer">{link.label}<span aria-hidden="true">↗</span></a></li>
        {/each}
      </ul>
    </section>
  {/each}

  <CentralDriveCard initial={centralDrive}/>
</main>

<style>
  .link-group {
    padding-block: 12px;
    border-block-start: 1px solid var(--border);
  }
  h2 { margin: 0; font-size: 1rem; color: var(--text-primary); }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 8.75rem), 1fr));
    column-gap: 12px;
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
  }
  li a {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-block-size: 44px;
    color: var(--accent-deep);
    text-decoration: underline;
    text-underline-offset: .2em;
  }
  li span { font-size: .8em; }
  li a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
</style>
