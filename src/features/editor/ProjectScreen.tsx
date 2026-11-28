import { useLocation } from 'wouter';
import { useT } from '@/app/i18n';
import { Card, Screen } from '@/ui';
import { CardEditorScreen } from './EditorScreen';
import { DocumentsScreen } from './DocumentsScreen';
import { PhotosScreen } from './PhotosScreen';
import { useProjectEditor } from './useProjectEditor';
import type { EditorSource } from './useProjectEditor';

/**
 * ProjectWorkspaceView: one project session (load, autosave, history) and the screen for its
 * mode.
 */
export function ProjectScreen({ source }: { readonly source: EditorSource }) {
  const t = useT();
  const [, navigate] = useLocation();
  const editor = useProjectEditor(source);

  if (editor.status === 'notFound') {
    return (
      <Screen
        title={t('editor.notFound')}
        backLabel={t('nav.back')}
        onBack={() => navigate('/library')}
      >
        <Card className="text-center">{t('editor.notFound')}</Card>
      </Screen>
    );
  }
  if (!editor.editor) {
    return (
      <Screen title={t('editor.loading')}>
        <p role="status" className="text-center text-fg-muted">
          {t('editor.loading')}
        </p>
      </Screen>
    );
  }
  switch (editor.editor.project.mode) {
    case 'personalPhotos':
      return <PhotosScreen editor={editor} />;
    case 'passport':
    case 'documents':
      return <DocumentsScreen editor={editor} />;
    default:
      return <CardEditorScreen editor={editor} />;
  }
}
