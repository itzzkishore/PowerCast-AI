"use client"

import { useState } from "react"
import { NeuCard } from "@/components/ui/neu-card"
import { NeuButton } from "@/components/ui/neu-button"
import { 
  Server, 
  Plug, 
  CheckCircle, 
  AlertCircle, 
  RefreshCw,
  Shield,
  Clock,
  Wifi,
  WifiOff,
  Settings2,
  Eye,
  EyeOff
} from "lucide-react"
import { cn } from "@/lib/utils"
import { toast } from "react-hot-toast"

interface ScadaConfig {
  endpoint: string
  port: number
  securityMode: "None" | "Sign" | "SignAndEncrypt"
  securityPolicy: "None" | "Basic256" | "Basic256Sha256"
  username: string
  password: string
  pollingInterval: number // seconds
}

interface ScadaStatus {
  connected: boolean
  lastPoll: string | null
  nodeCount: number
  error: string | null
}

const DEFAULT_CONFIG: ScadaConfig = {
  endpoint: "opc.tcp://localhost",
  port: 4840,
  securityMode: "None",
  securityPolicy: "None",
  username: "",
  password: "",
  pollingInterval: 30,
}

export function ScadaConnector() {
  const [config, setConfig] = useState<ScadaConfig>(DEFAULT_CONFIG)
  const [status, setStatus] = useState<ScadaStatus>({
    connected: false,
    lastPoll: null,
    nodeCount: 0,
    error: null,
  })
  const [isTesting, setIsTesting] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [isExpanded, setIsExpanded] = useState(false)

  const handleTestConnection = async () => {
    setStatus({
      connected: false,
      lastPoll: null,
      nodeCount: 0,
      error: "Live SCADA / OPC UA protocol client is not implemented in this backend. No connection was attempted.",
    })
    toast.error("SCADA connector is not implemented yet")
  }

  const handleSaveConfig = () => {
    // Never persist credentials/passwords in browser localStorage
    const { password: _omitted, ...safeDraft } = config
    void _omitted
    localStorage.setItem("scada-config", JSON.stringify(safeDraft))
    toast.success("SCADA endpoint draft saved locally (password excluded)")
  }

  const updateConfig = (updates: Partial<ScadaConfig>) => {
    setConfig(prev => ({ ...prev, ...updates }))
  }

  return (
    <NeuCard variant="flat" padding="md">
      <div className="space-y-4">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Server className="w-5 h-5 text-(--accent-primary)" />
            <h3 className="font-bold text-(--text-primary)">SCADA / OPC UA Connector</h3>
            <span className="px-1.5 py-0.5 text-[8px] font-black uppercase border border-(--border-default) text-(--text-muted)">
              NOT IMPLEMENTED
            </span>
          </div>
          <div className="flex items-center gap-2">
            <div className={cn(
              "flex items-center gap-1.5 px-2 py-1 rounded-none text-[9px] font-black uppercase tracking-widest font-medium",
              status.connected 
                ? "bg-(--accent-success)/10 text-(--accent-success)"
                : "bg-(--text-muted)/10 text-(--text-muted)"
            )}>
              {status.connected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
              {status.connected ? "Connected" : "Disconnected"}
            </div>
            <button
              onClick={() => setIsExpanded(!isExpanded)}
              className="p-1.5 rounded-none hover:bg-(--background-secondary) transition-colors"
            >
              <Settings2 className="w-4 h-4 text-(--text-muted)" />
            </button>
          </div>
        </div>

        {/* Connection Status Summary */}
        {status.connected && (
          <div className="grid grid-cols-3 gap-2 text-[9px] font-black uppercase tracking-widest">
            <div className="p-2 rounded-none bg-(--background-secondary)">
              <p className="text-(--text-muted)">Nodes</p>
              <p className="font-semibold text-(--text-primary)">{status.nodeCount}</p>
            </div>
            <div className="p-2 rounded-none bg-(--background-secondary)">
              <p className="text-(--text-muted)">Polling</p>
              <p className="font-semibold text-(--text-primary)">{config.pollingInterval}s</p>
            </div>
            <div className="p-2 rounded-none bg-(--background-secondary)">
              <p className="text-(--text-muted)">Last Poll</p>
              <p className="font-semibold text-(--text-primary)">
                {status.lastPoll 
                  ? new Date(status.lastPoll).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  : "—"
                }
              </p>
            </div>
          </div>
        )}

        {/* Error Display */}
        {status.error && (
          <div className="flex items-center gap-2 p-2 rounded-none bg-(--accent-danger)/10 text-[9px] font-black uppercase tracking-widest text-(--accent-danger)">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{status.error}</span>
          </div>
        )}

        {/* Expanded Configuration */}
        <div className={cn(
          "grid transition-all duration-300 ease-in-out overflow-hidden",
          isExpanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        )}>
          <div className="min-h-0 space-y-3 pt-2 border-t border-(--border-default)">
            {/* Endpoint Configuration */}
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2 space-y-1">
                <label className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">OPC UA Endpoint</label>
                <input
                  type="text"
                  value={config.endpoint}
                  onChange={(e) => updateConfig({ endpoint: e.target.value })}
                  placeholder="opc.tcp://192.168.1.100"
                  className="w-full px-3 py-2 bg-(--surface-elevated) border border-(--border-default) rounded-none text-[10px] font-black uppercase tracking-widest text-(--text-primary) placeholder:text-(--text-subtle) focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">Port</label>
                <input
                  type="number"
                  value={config.port}
                  onChange={(e) => updateConfig({ port: parseInt(e.target.value) || 4840 })}
                  className="w-full px-3 py-2 bg-(--surface-elevated) border border-(--border-default) rounded-none text-[10px] font-black uppercase tracking-widest text-(--text-primary) focus:outline-none"
                />
              </div>
            </div>

            {/* Security Configuration */}
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="text-[9px] font-black uppercase tracking-widest text-(--text-muted) flex items-center gap-1">
                  <Shield className="w-3 h-3" /> Security Mode
                </label>
                <select
                  value={config.securityMode}
                  onChange={(e) => updateConfig({ securityMode: e.target.value as ScadaConfig["securityMode"] })}
                  className="w-full px-3 py-2 bg-(--surface-elevated) border border-(--border-default) rounded-none text-[10px] font-black uppercase tracking-widest text-(--text-primary) focus:outline-none"
                >
                  <option value="None">None</option>
                  <option value="Sign">Sign</option>
                  <option value="SignAndEncrypt">Sign & Encrypt</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">Security Policy</label>
                <select
                  value={config.securityPolicy}
                  onChange={(e) => updateConfig({ securityPolicy: e.target.value as ScadaConfig["securityPolicy"] })}
                  className="w-full px-3 py-2 bg-(--surface-elevated) border border-(--border-default) rounded-none text-[10px] font-black uppercase tracking-widest text-(--text-primary) focus:outline-none"
                >
                  <option value="None">None</option>
                  <option value="Basic256">Basic256</option>
                  <option value="Basic256Sha256">Basic256Sha256</option>
                </select>
              </div>
            </div>

            {/* Authentication */}
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">Username (optional)</label>
                <input
                  type="text"
                  value={config.username}
                  onChange={(e) => updateConfig({ username: e.target.value })}
                  placeholder="admin"
                  className="w-full px-3 py-2 bg-(--surface-elevated) border border-(--border-default) rounded-none text-[10px] font-black uppercase tracking-widest text-(--text-primary) placeholder:text-(--text-subtle) focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">Password</label>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    value={config.password}
                    onChange={(e) => updateConfig({ password: e.target.value })}
                    placeholder="••••••••"
                    className="w-full px-3 py-2 pr-8 bg-(--surface-elevated) border border-(--border-default) rounded-none text-[10px] font-black uppercase tracking-widest text-(--text-primary) placeholder:text-(--text-subtle) focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-(--text-muted) hover:text-(--text-primary)"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>

            {/* Polling Interval */}
            <div className="space-y-1">
              <label className="text-[9px] font-black uppercase tracking-widest text-(--text-muted) flex items-center gap-1">
                <Clock className="w-3 h-3" /> Polling Interval (seconds)
              </label>
              <input
                type="number"
                value={config.pollingInterval}
                onChange={(e) => updateConfig({ pollingInterval: Math.max(5, parseInt(e.target.value) || 30) })}
                min={5}
                max={300}
                className="w-full px-3 py-2 bg-(--surface-elevated) border border-(--border-default) rounded-none text-[10px] font-black uppercase tracking-widest text-(--text-primary) focus:outline-none"
              />
            </div>

            {/* Action Buttons */}
            <div className="flex items-center gap-2 pt-2">
              <NeuButton
                variant="primary"
                size="sm"
                onClick={handleTestConnection}
                loading={isTesting}
                disabled={isTesting}
              >
                <Plug className="w-4 h-4 mr-1" />
                Test Connection
              </NeuButton>
              <NeuButton
                variant="ghost"
                size="sm"
                onClick={handleSaveConfig}
              >
                Save Config
              </NeuButton>
            </div>
          </div>
        </div>

        {/* Collapsed Quick Actions */}
        {!isExpanded && !status.connected && (
          <NeuButton
            variant="ghost"
            size="sm"
            onClick={() => setIsExpanded(true)}
            className="w-full"
          >
            <Settings2 className="w-4 h-4 mr-2" />
            Configure SCADA Connection
          </NeuButton>
        )}
      </div>
    </NeuCard>
  )
}
