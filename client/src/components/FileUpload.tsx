import { useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { FileSpreadsheet, UploadCloud, X } from 'lucide-react'

interface FileUploadProps {
  file: File | null
  error?: string
  onFileChange: (file: File | null) => string | null
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

export function getFileExtension(fileName: string): string {
  const extension = fileName.split('.').pop()
  return extension ? extension.toUpperCase() : 'FILE'
}

export function FileUpload({ file, error, onFileChange }: FileUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [isDragging, setIsDragging] = useState(false)

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return
    onFileChange(files[0] ?? null)
  }

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    handleFiles(event.target.files)
  }

  const handleDropFiles = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setIsDragging(false)
    handleFiles(event.dataTransfer.files)
  }

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setIsDragging(true)
  }

  const openPicker = () => inputRef.current?.click()

  return (
    <div className="file-upload-wrap">
      <input
        ref={inputRef}
        id="upload-file"
        className="sr-only"
        type="file"
        accept=".csv,.xml,.xlsx,text/csv,text/xml,application/xml,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        onChange={handleInputChange}
        aria-describedby={error ? 'upload-file-error' : 'upload-file-help'}
      />

      {!file ? (
        <div
          className={`drop-zone${isDragging ? ' drop-zone--active' : ''}${error ? ' drop-zone--error' : ''}`}
          onDragOver={handleDragOver}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDropFiles}
          role="button"
          tabIndex={0}
          onClick={openPicker}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              openPicker()
            }
          }}
          aria-label="Select a CSV, XML, or XLSX file"
        >
          <div className="upload-icon"><UploadCloud size={24} strokeWidth={1.8} /></div>
          <div>
            <p className="drop-title">Drag and drop your file here or <span>browse</span></p>
            <p className="drop-help" id="upload-file-help">Supported formats: CSV, XML, XLSX</p>
          </div>
        </div>
      ) : (
        <div className="file-selected">
          <div className="file-selected__icon"><FileSpreadsheet size={22} /></div>
          <div className="file-selected__details">
            <p className="file-name">{file.name}</p>
            <p>{getFileExtension(file.name)} · {formatFileSize(file.size)}</p>
          </div>
          <button
            className="icon-button"
            type="button"
            onClick={() => onFileChange(null)}
            aria-label={`Remove ${file.name}`}
            title="Remove file"
          >
            <X size={18} />
          </button>
        </div>
      )}

    </div>
  )
}
