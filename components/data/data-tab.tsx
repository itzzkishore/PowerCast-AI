"use client"

import { useState, useCallback, useEffect } from "react"
import { NeuCard, NeuCardHeader, NeuCardTitle, NeuCardContent } from "@/components/ui/neu-card"
import { NeuButton } from "@/components/ui/neu-button"
import {
  Upload,
  FileSpreadsheet,
  CheckCircle,
  Clock,
  Trash2,
  Sun,
  Droplets,
  Atom,
  Flame,
  Wind,
  AlertCircle,
  X,
  FileCheck,
  AlertTriangle,
  Database,
  RefreshCw,
} from "lucide-react"
import { cn } from "@/lib/utils"
import type { PlantType } from "@/lib/types/plant"
import {
  parseCSV,
  validateCSV,
  getDataSummary,
  MIN_XGBOOST_HISTORY_SAMPLES,
  type CSVParseResult,
} from "@/lib/utils/csv-parser"
import {
  uploadCSVToBackend,
  fetchUploadsList,
  deleteUploadRecord,
  ForecastApiError,
  type BackendUploadResponse,
} from "@/lib/services/forecast-service"

const PLANT_TYPES: { value: PlantType; label: string; icon: typeof Sun; color: string }[] = [
  { value: "solar", label: "Solar", icon: Sun, color: "var(--plant-solar)" },
  { value: "hydro", label: "Hydro", icon: Droplets, color: "var(--plant-hydro)" },
  { value: "nuclear", label: "Nuclear", icon: Atom, color: "var(--plant-nuclear)" },
  { value: "thermal", label: "Thermal", icon: Flame, color: "var(--plant-thermal)" },
  { value: "wind", label: "Wind", icon: Wind, color: "var(--plant-wind)" },
]

const REGION_OPTIONS = ["SOUTH_TN_TNEB", "SWISS_GRID"]

export function DataTab() {
  const [selectedType, setSelectedType] = useState<PlantType>("solar")
  const [regionCode, setRegionCode] = useState("SOUTH_TN_TNEB")
  const [plantName, setPlantName] = useState("")
  const [isDragging, setIsDragging] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [parseResult, setParseResult] = useState<CSVParseResult | null>(null)
  const [validationErrors, setValidationErrors] = useState<string[]>([])
  const [validationWarnings, setValidationWarnings] = useState<string[]>([])
  const [isUploading, setIsUploading] = useState(false)
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)

  const [uploadHistory, setUploadHistory] = useState<BackendUploadResponse[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [databaseConfigured, setDatabaseConfigured] = useState<boolean | null>(null)

  const loadUploads = useCallback(async () => {
    setHistoryLoading(true)
    setHistoryError(null)
    try {
      const resp = await fetchUploadsList()
      setUploadHistory(resp.uploads || [])
      setDatabaseConfigured(resp.database_configured)
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "Failed to fetch uploads from backend.")
      setUploadHistory([])
      setDatabaseConfigured(null)
    } finally {
      setHistoryLoading(false)
    }
  }, [])

  useEffect(() => {
    loadUploads()
  }, [loadUploads])

  const handleDrag = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(e.type === "dragenter" || e.type === "dragover")
  }, [])

  const processFile = async (selectedFile: File) => {
    setFile(selectedFile)
    setUploadSuccess(null)
    setUploadError(null)
    setValidationErrors([])
    setValidationWarnings([])

    if (!plantName) {
      setPlantName(selectedFile.name.replace(/\.csv$/i, "").replace(/_/g, " "))
    }

    const result = await parseCSV(selectedFile)
    setParseResult(result)

    const validation = validateCSV(result, selectedType)
    setValidationErrors(validation.errors)
    setValidationWarnings(validation.warnings)

    if (result.data.length > 0 && result.columns.includes("region_code")) {
      const csvRegion = String(result.data[0].region_code || "").trim().toUpperCase()
      if (csvRegion) setRegionCode(csvRegion)
    }
  }

  const handleDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setIsDragging(false)
      const droppedFile = e.dataTransfer.files[0]
      if (droppedFile && droppedFile.name.toLowerCase().endsWith(".csv")) {
        await processFile(droppedFile)
      } else {
        setValidationErrors(["Please upload a CSV file"])
      }
    },
    [selectedType, plantName]
  )

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0]
    if (selectedFile && selectedFile.name.toLowerCase().endsWith(".csv")) {
      await processFile(selectedFile)
    } else if (selectedFile) {
      setValidationErrors(["Please upload a CSV file"])
    }
  }

  const handleUpload = async () => {
    if (!file || !parseResult || validationErrors.length > 0) return

    setIsUploading(true)
    setUploadSuccess(null)
    setUploadError(null)

    try {
      const created = await uploadCSVToBackend(file, regionCode)
      setUploadSuccess(
        `Persisted ${created.rows_count.toLocaleString()} row(s) for ${created.region_code || regionCode} (upload ID: ${created.id}).`
      )
      setUploadHistory((prev) => [created, ...prev])
      setFile(null)
      setParseResult(null)
      setPlantName("")
    } catch (err) {
      if (err instanceof ForecastApiError) {
        setUploadError(`[${err.code}] ${err.message}`)
      } else {
        setUploadError(err instanceof Error ? err.message : "Upload failed.")
      }
    } finally {
      setIsUploading(false)
    }
  }

  const clearFile = () => {
    setFile(null)
    setParseResult(null)
    setValidationErrors([])
    setValidationWarnings([])
    setUploadSuccess(null)
    setUploadError(null)
  }

  const deleteUpload = async (id: string) => {
    try {
      await deleteUploadRecord(id)
      setUploadHistory((prev) => prev.filter((u) => u.id !== id))
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "Failed to delete upload.")
    }
  }

  const summary = parseResult ? getDataSummary(parseResult.data) : null
  const totalRecords = uploadHistory.reduce((sum, u) => sum + (u.rows_count || 0), 0)

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h2 className="text-xl data-mono font-bold text-(--text-primary) mb-2">
          Data Management
        </h2>
        <p className="text-(--text-muted)">
          Upload historical 15-minute CSV observations to FastAPI / Supabase
        </p>
      </div>

      {databaseConfigured === false && (
        <div className="p-3 border border-(--accent-warning) bg-(--accent-warning)/10 flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
          <Database className="w-4 h-4 text-(--accent-warning) shrink-0" />
          <span>
            Supabase database is not configured on the backend. CSV validation runs, but persistence will return HTTP 503.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* CSV Uploader */}
        <NeuCard variant="raised" padding="lg">
          <NeuCardHeader>
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-(--accent-primary)" />
              <NeuCardTitle>Upload Forecast Data</NeuCardTitle>
            </div>
          </NeuCardHeader>
          <NeuCardContent>
            {/* Region Selector */}
            <div className="mb-4">
              <label className="block text-[10px] font-black uppercase tracking-widest text-(--text-muted) mb-2">
                Grid Region Code
              </label>
              <select
                value={regionCode}
                onChange={(e) => setRegionCode(e.target.value)}
                className="w-full px-4 py-2.5 bg-(--surface-elevated) border border-(--border-default) rounded-none text-[10px] font-black uppercase tracking-widest text-(--text-primary) focus:outline-none"
              >
                {Array.from(new Set([...REGION_OPTIONS, regionCode])).map((r) => (
                  <option key={r} value={r} className="bg-(--surface) text-(--text-primary)">
                    {r}
                  </option>
                ))}
              </select>
            </div>

            {/* Plant Type Selector */}
            <div className="mb-4">
              <label className="block text-[10px] font-black uppercase tracking-widest text-(--text-muted) mb-2">
                Plant Type (validation hint)
              </label>
              <div className="flex flex-wrap gap-2">
                {PLANT_TYPES.map((pt) => {
                  const Icon = pt.icon
                  return (
                    <button
                      key={pt.value}
                      onClick={() => setSelectedType(pt.value)}
                      className={cn(
                        "px-3 py-2 rounded-none text-[10px] font-black uppercase tracking-widest transition-all flex items-center gap-2",
                        selectedType === pt.value
                          ? "neu-pressed"
                          : "glass-panel border border-(--border-default) hover:scale-[1.02]"
                      )}
                      style={{
                        color: selectedType === pt.value ? pt.color : "var(--text-secondary)",
                      }}
                    >
                      <Icon className="w-4 h-4" />
                      {pt.label}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Plant Name Input */}
            <div className="mb-4">
              <label className="block text-[10px] font-black uppercase tracking-widest text-(--text-muted) mb-2">
                Label / Dataset Name
              </label>
              <input
                type="text"
                value={plantName}
                onChange={(e) => setPlantName(e.target.value)}
                placeholder="e.g., Tamil Nadu Load 2024"
                className="w-full px-4 py-3 bg-(--surface-elevated) border border-(--border-default) rounded-none text-(--text-primary) placeholder:text-(--text-subtle) focus:outline-none focus:ring-2 focus:ring-(--accent-primary)"
              />
            </div>

            {/* Drop Zone */}
            <div
              onDragEnter={handleDrag}
              onDragLeave={handleDrag}
              onDragOver={handleDrag}
              onDrop={handleDrop}
              className={cn(
                "relative border-2 border-dashed rounded-none p-8 text-center transition-all cursor-pointer",
                isDragging
                  ? "border-(--accent-primary) bg-(--accent-primary)/5"
                  : "border-(--border-default) hover:border-(--accent-primary)/50"
              )}
            >
              <input
                type="file"
                accept=".csv"
                onChange={handleFileSelect}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />

              {file ? (
                <div className="flex items-center justify-center gap-3">
                  <FileCheck className="w-8 h-8 text-(--accent-primary)" />
                  <div className="text-left">
                    <p className="font-medium text-(--text-primary)">{file.name}</p>
                    <p className="text-[10px] font-black uppercase tracking-widest text-(--text-muted)">
                      {(file.size / 1024).toFixed(1)} KB
                      {parseResult && ` • ${parseResult.rowCount.toLocaleString()} rows`}
                    </p>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      clearFile()
                    }}
                    className="p-1 glass-panel border border-(--border-default) rounded-none"
                    aria-label="Clear file"
                  >
                    <X className="w-4 h-4 text-(--text-muted)" />
                  </button>
                </div>
              ) : (
                <>
                  <Upload className="w-12 h-12 mx-auto mb-4 text-(--text-muted)" />
                  <p className="text-(--text-primary) font-medium mb-1">
                    Drag &amp; drop your CSV file here
                  </p>
                  <p className="text-[10px] font-black uppercase tracking-widest text-(--text-muted)">
                    Required: timestamp, output_mw (min {MIN_XGBOOST_HISTORY_SAMPLES} rows for inference)
                  </p>
                </>
              )}
            </div>

            {validationErrors.length > 0 && (
              <div className="mt-4 p-4 rounded-none border border-(--accent-danger) bg-(--accent-danger)/10 space-y-2">
                {validationErrors.map((error, i) => (
                  <div key={i} className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-(--accent-danger) mt-0.5 shrink-0" />
                    <p className="text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
                      {error}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {validationWarnings.length > 0 && (
              <div className="mt-4 p-4 rounded-none bg-(--accent-warning)/10 space-y-2">
                {validationWarnings.slice(0, 4).map((warning, i) => (
                  <div key={i} className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-(--accent-warning) mt-0.5 shrink-0" />
                    <p className="text-[10px] font-black uppercase tracking-widest text-(--text-secondary)">
                      {warning}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {summary && summary.rowCount > 0 && validationErrors.length === 0 && (
              <div className="mt-4 p-4 glass-panel border border-(--border-default) rounded-none">
                <p className="text-[10px] font-black uppercase tracking-widest text-(--text-primary) mb-2">
                  Data Summary
                </p>
                <div className="grid grid-cols-2 gap-2 text-[9px] font-black uppercase tracking-widest">
                  <div>
                    <span className="text-(--text-muted)">Records: </span>
                    <span className="text-(--text-primary)">{summary.rowCount.toLocaleString()}</span>
                  </div>
                  <div>
                    <span className="text-(--text-muted)">Avg Output: </span>
                    <span className="text-(--text-primary)">{summary.avgOutput.toFixed(0)} MW</span>
                  </div>
                  <div>
                    <span className="text-(--text-muted)">Min: </span>
                    <span className="text-(--text-primary)">{summary.minOutput.toFixed(0)} MW</span>
                  </div>
                  <div>
                    <span className="text-(--text-muted)">Max: </span>
                    <span className="text-(--text-primary)">{summary.maxOutput.toFixed(0)} MW</span>
                  </div>
                </div>
              </div>
            )}

            {uploadSuccess && (
              <div className="mt-4 p-4 rounded-none border border-(--accent-success) bg-(--accent-success)/10 flex items-center gap-3">
                <CheckCircle className="w-5 h-5 text-(--accent-success) shrink-0" />
                <p className="text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
                  {uploadSuccess}
                </p>
              </div>
            )}

            {uploadError && (
              <div className="mt-4 p-4 rounded-none border border-(--accent-danger) bg-(--accent-danger)/10 flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-(--accent-danger) shrink-0 mt-0.5" />
                <p className="text-[10px] font-black text-(--text-primary)">{uploadError}</p>
              </div>
            )}

            {file && validationErrors.length === 0 && (
              <NeuButton
                className="w-full mt-4"
                onClick={handleUpload}
                loading={isUploading}
                disabled={isUploading}
              >
                <Upload className="w-4 h-4 mr-2" />
                Upload to Backend ({regionCode})
              </NeuButton>
            )}
          </NeuCardContent>
        </NeuCard>

        {/* Upload History from Backend */}
        <NeuCard variant="raised" padding="lg">
          <NeuCardHeader>
            <div className="flex items-center justify-between w-full">
              <div className="flex items-center gap-2">
                <Clock className="w-5 h-5 text-(--accent-primary)" />
                <NeuCardTitle>Backend Uploads</NeuCardTitle>
              </div>
              <button
                onClick={loadUploads}
                className="p-1.5 border border-(--border-default) hover:border-(--accent-primary)"
                aria-label="Refresh uploads"
              >
                <RefreshCw className={cn("w-3.5 h-3.5", historyLoading && "animate-spin")} />
              </button>
            </div>
          </NeuCardHeader>
          <NeuCardContent>
            {historyError && (
              <div className="p-3 mb-3 border border-(--accent-danger) bg-(--accent-danger)/10 text-[10px] font-black text-(--text-primary)">
                {historyError}
              </div>
            )}
            <div className="space-y-3">
              {historyLoading ? (
                <div className="text-center py-8 text-(--text-muted) text-[10px] font-black uppercase tracking-widest">
                  Loading upload records...
                </div>
              ) : uploadHistory.length === 0 ? (
                <div className="text-center py-8 text-(--text-muted) text-[10px] font-black uppercase tracking-widest">
                  No persisted uploads found
                </div>
              ) : (
                uploadHistory.map((upload) => (
                  <div
                    key={upload.id}
                    className="p-4 glass-panel border border-(--border-default) rounded-none flex items-center justify-between"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <FileSpreadsheet className="w-5 h-5 text-(--accent-primary) shrink-0" />
                      <div className="min-w-0">
                        <p className="text-(--text-primary) text-[10px] font-black uppercase tracking-widest truncate">
                          {upload.filename}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
                          <span>{upload.region_code || String(upload.metadata?.region_code || "—")}</span>
                          <span>•</span>
                          <span>{(upload.rows_count || 0).toLocaleString()} rows</span>
                          <span>•</span>
                          <span>{upload.status}</span>
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => deleteUpload(upload.id)}
                      className="p-2 rounded-none hover:bg-(--background-secondary) transition-colors shrink-0"
                      aria-label={`Delete ${upload.filename}`}
                    >
                      <Trash2 className="w-4 h-4 text-(--text-muted) hover:text-(--accent-danger)" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </NeuCardContent>
        </NeuCard>
      </div>

      {/* Real Data Summary */}
      <NeuCard variant="flat" padding="lg">
        <NeuCardHeader>
          <NeuCardTitle>Persistence Summary</NeuCardTitle>
        </NeuCardHeader>
        <NeuCardContent>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="text-center p-4 bg-(--surface-elevated) border border-(--border-default) rounded-none">
              <p className="text-xl data-mono font-bold text-(--accent-primary)">
                {databaseConfigured === null ? "—" : databaseConfigured ? "ON" : "OFF"}
              </p>
              <p className="text-[10px] font-black uppercase tracking-widest text-(--text-muted)">
                Supabase Config
              </p>
            </div>
            <div className="text-center p-4 bg-(--surface-elevated) border border-(--border-default) rounded-none">
              <p className="text-xl data-mono font-bold text-(--text-primary)">
                {totalRecords.toLocaleString()}
              </p>
              <p className="text-[10px] font-black uppercase tracking-widest text-(--text-muted)">
                Persisted Rows
              </p>
            </div>
            <div className="text-center p-4 bg-(--surface-elevated) border border-(--border-default) rounded-none">
              <p className="text-xl data-mono font-bold text-(--accent-primary)">
                {uploadHistory.length}
              </p>
              <p className="text-[10px] font-black uppercase tracking-widest text-(--text-muted)">
                Upload Records
              </p>
            </div>
            <div className="text-center p-4 bg-(--surface-elevated) border border-(--border-default) rounded-none">
              <p className="text-xl data-mono font-bold text-(--text-primary)">
                {MIN_XGBOOST_HISTORY_SAMPLES}
              </p>
              <p className="text-[10px] font-black uppercase tracking-widest text-(--text-muted)">
                Min Samples (XGB)
              </p>
            </div>
          </div>
        </NeuCardContent>
      </NeuCard>
    </div>
  )
}
