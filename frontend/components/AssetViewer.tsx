import { Preview } from '../preview';
import { fileSize, fileUrl, type ProjectFile } from '../files';

export default function AssetViewer({
  projectId,
  item,
  onEditSource,
  dirty = false,
}: {
  projectId: string;
  item: ProjectFile;
  onEditSource: () => void;
  dirty?: boolean;
}) {
  return (
    <div className="asset-viewer">
      <div className="file-context">
        <span title={item.path}>{item.path}</span>
        <small>
          {item.mime} · {fileSize(item.size)}
        </small>
        {item.kind === 'text' && <button onClick={onEditSource}>Edit source</button>}
      </div>
      {dirty && (
        <p className="asset-draft-note">
          Preview shows the saved file. Save your source changes to update it.
        </p>
      )}
      <Preview
        readOnly
        artifact={{
          id: `${projectId}/${item.path}/${item.revision}`,
          name: item.path,
          mime: item.mime,
          extension: item.extension,
          size: item.size,
          engine: '',
          url: fileUrl(projectId, item),
          download_url: fileUrl(projectId, item, true),
          preview_capability: item.preview_capability,
        }}
      />
    </div>
  );
}
