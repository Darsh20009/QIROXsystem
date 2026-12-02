import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useLocation } from "wouter";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useFeatureFlags } from "@/features/customer-journey/hooks/use-feature-flags";
import {
  Plus, Code2, Globe, Server, FileCode, Trash2, Play, Square,
  MoreVertical, Loader2, FolderOpen, Pencil, type LucideIcon
} from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface SandboxProject {
  id: string;
  name: string;
  nameAr?: string;
  description?: string;
  template: string;
  runtime: string;
  isRunning: boolean;
  status?: string;
  createdAt?: string;
  updatedAt?: string;
  logoUrl?: string;
  githubRepo?: string;
  githubProvisioningStatus?: string;
  githubError?: string;
}

interface TemplateMeta {
  icon: LucideIcon;
  label: string;
  labelAr: string;
  color: string;
}

const TEMPLATE_META: Record<string, TemplateMeta> = {
  blank: { icon: Server, label: "Node.js API", labelAr: "Node.js API", color: "bg-black dark:bg-white" },
  express: { icon: Server, label: "Express", labelAr: "Express", color: "bg-gray-600" },
  static: { icon: Globe, label: "HTML/CSS/JS", labelAr: "HTML/CSS/JS", color: "bg-black dark:bg-white" },
  react: { icon: Code2, label: "React", labelAr: "React", color: "bg-black dark:bg-white" },
  vue: { icon: Code2, label: "Vue", labelAr: "Vue", color: "bg-black dark:bg-white" },
  nextjs: { icon: FileCode, label: "Next.js", labelAr: "Next.js", color: "bg-black" },
};

export default function SystemBuilder() {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { flags: featureFlags, isLoading: featureFlagsLoading } = useFeatureFlags();
  const buildLifecycleEnabled = featureFlags.FEATURE_QIROX_BUILD_V1 ?? true;
  const [dialogOpen, setDialogOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newTemplate, setNewTemplate] = useState("blank");
  const [createGitHubRepo, setCreateGitHubRepo] = useState(true);
  const [renameDialog, setRenameDialog] = useState<{ id: string; name: string } | null>(null);
  const [renameName, setRenameName] = useState("");

  const { data: projects, isLoading, isError, error, refetch, isFetching } = useQuery<SandboxProject[], Error>({
    queryKey: ["/api/sandbox/projects"],
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/sandbox/projects", {
        name: newName,
        description: newDesc,
        template: newTemplate,
        createGitHubRepo: buildLifecycleEnabled && createGitHubRepo,
      });
      return res.json();
    },
    onSuccess: (data: SandboxProject) => {
      queryClient.invalidateQueries({ queryKey: ["/api/sandbox/projects"] });
      setDialogOpen(false);
      setNewName("");
      setNewDesc("");
      setNewTemplate("blank");
      setCreateGitHubRepo(true);
      toast({
        title: data.githubError
          ? (ar ? "تم إنشاء المشروع، لكن ربط GitHub يحتاج متابعة" : "Project created; GitHub needs attention")
          : (ar ? "تم إنشاء المشروع" : "Project created"),
        description: data.githubError || (data.githubRepo ? data.githubRepo : undefined),
        variant: data.githubError ? "destructive" : undefined,
      });
      navigate(`/employee/system-builder/${data.id}`);
    },
    onError: (err: Error) => {
      toast({ title: ar ? "خطأ" : "Error", description: err.message, variant: "destructive" });
    },
  });

  const renameMutation = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      await apiRequest("PATCH", `/api/sandbox/projects/${id}`, { name });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/sandbox/projects"] });
      setRenameDialog(null);
      toast({ title: ar ? "تم التعديل" : "Renamed" });
    },
    onError: (err: Error) => {
      toast({ title: ar ? "خطأ" : "Error", description: err.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/sandbox/projects/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/sandbox/projects"] });
      toast({ title: ar ? "تم حذف المشروع" : "Project deleted" });
    },
    onError: (err: Error) => {
      toast({ title: ar ? "خطأ" : "Error", description: err.message, variant: "destructive" });
    },
  });

  return (
    <div className="min-h-screen bg-background p-6" dir={ar ? "rtl" : "ltr"}>
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-2xl font-bold" data-testid="text-page-title">
              {ar ? "صانع الأنظمة" : "System Builder"}
            </h1>
            <p className="text-muted-foreground mt-1">
              {ar ? "أنشئ وأدر مشاريعك البرمجية" : "Create and manage your coding projects"}
            </p>
          </div>
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild>
              <Button data-testid="button-new-project">
                <Plus className="w-4 h-4 me-2" />
                {ar ? "مشروع جديد" : "New Project"}
              </Button>
            </DialogTrigger>
            <DialogContent dir={ar ? "rtl" : "ltr"}>
              <DialogHeader>
                <DialogTitle>{ar ? "إنشاء مشروع جديد" : "Create New Project"}</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 mt-4">
                <Input
                  placeholder={ar ? "اسم المشروع" : "Project name"}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  data-testid="input-project-name"
                />
                <Textarea
                  placeholder={ar ? "وصف المشروع (اختياري)" : "Description (optional)"}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  data-testid="input-project-description"
                />
                <Select value={newTemplate} onValueChange={setNewTemplate}>
                  <SelectTrigger data-testid="select-template">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="static">HTML/CSS/JS</SelectItem>
                    <SelectItem value="blank">Node.js API</SelectItem>
                    <SelectItem value="express">Express</SelectItem>
                    <SelectItem value="react">React</SelectItem>
                    <SelectItem value="vue">Vue</SelectItem>
                    <SelectItem value="nextjs">Next.js</SelectItem>
                  </SelectContent>
                </Select>
                {buildLifecycleEnabled && (
                  <label className="flex items-start gap-3 rounded-lg border border-border bg-muted/30 p-3 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4 accent-primary"
                      checked={createGitHubRepo}
                      onChange={(event) => setCreateGitHubRepo(event.target.checked)}
                      data-testid="checkbox-create-github-repo"
                    />
                    <span className="space-y-1">
                      <span className="block font-medium">
                        {ar ? "أنشئ مستودع GitHub خاصاً ومستقلاً" : "Create a separate private GitHub repository"}
                      </span>
                      <span className="block text-xs leading-5 text-muted-foreground">
                        {ar
                          ? "سيُنشأ مستودع جديد في حساب GitHub المتصل ويُرفع إليه قالب المشروع. اضغط إنشاء للموافقة على ذلك."
                          : "Creates a new repository in the connected GitHub account and uploads this project template. Clicking Create approves this action."}
                      </span>
                    </span>
                  </label>
                )}
                <Button
                  className="w-full"
                  onClick={() => createMutation.mutate()}
                  disabled={!newName.trim() || createMutation.isPending || featureFlagsLoading}
                  data-testid="button-create-project"
                >
                  {createMutation.isPending && <Loader2 className="w-4 h-4 me-2 animate-spin" />}
                  {createGitHubRepo && buildLifecycleEnabled
                    ? (ar ? "إنشاء المشروع والمستودع" : "Create project and repository")
                    : (ar ? "إنشاء" : "Create")}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
          </div>
        ) : isError ? (
          <div className="mx-auto max-w-xl rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center" role="alert">
            <p className="font-medium">{ar ? "تعذر تحميل مشاريع صانع الأنظمة" : "Could not load System Builder projects"}</p>
            <p className="mt-2 text-sm text-muted-foreground">
              {error.message || (ar ? "تحقق من صلاحية حسابك ثم أعد المحاولة." : "Check your account access and try again.")}
            </p>
            <Button className="mt-4" variant="outline" onClick={() => refetch()} disabled={isFetching}>
              {isFetching && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {ar ? "إعادة المحاولة" : "Retry"}
            </Button>
          </div>
        ) : !projects?.length ? (
          <div className="text-center py-20">
            <FileCode className="w-16 h-16 mx-auto text-muted-foreground/30 mb-4" />
            <p className="text-muted-foreground text-lg">
              {ar ? "لا توجد مشاريع بعد" : "No projects yet"}
            </p>
            <p className="text-muted-foreground/70 text-sm mt-1">
              {ar ? "أنشئ مشروعك الأول للبدء" : "Create your first project to get started"}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {projects.map((p) => {
              const meta = TEMPLATE_META[p.template] || TEMPLATE_META.blank;
              const Icon = meta.icon;
              return (
                <Card
                  key={p.id}
                  className="group cursor-pointer hover:border-primary/50 transition-colors"
                  data-testid={`card-project-${p.id}`}
                >
                  <CardContent className="p-5">
                    <div className="flex items-start justify-between mb-3">
                      <div
                        className="flex items-center gap-3 flex-1 min-w-0"
                        onClick={() => navigate(`/employee/system-builder/${p.id}`)}
                      >
                        {p.logoUrl
                          ? <img src={p.logoUrl} alt="" className="h-10 w-10 flex-shrink-0 rounded-lg border border-border bg-white object-contain p-1" />
                          : <div className={`w-10 h-10 rounded-lg ${meta.color} flex items-center justify-center flex-shrink-0`}>
                            <Icon className="w-5 h-5 text-white" />
                          </div>}
                        <div className="min-w-0">
                          <h3 className="font-semibold truncate">{p.name}</h3>
                          <p className="text-xs text-muted-foreground">{meta.label}</p>
                        </div>
                      </div>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-8 w-8" data-testid={`button-menu-${p.id}`}>
                            <MoreVertical className="w-4 h-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align={ar ? "start" : "end"}>
                          <DropdownMenuItem
                            onClick={() => navigate(`/employee/system-builder/${p.id}`)}
                            data-testid={`button-open-${p.id}`}
                          >
                            <FolderOpen className="w-4 h-4 me-2" />
                            {ar ? "فتح" : "Open"}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => {
                              setRenameDialog({ id: p.id, name: p.name });
                              setRenameName(p.name);
                            }}
                            data-testid={`button-rename-${p.id}`}
                          >
                            <Pencil className="w-4 h-4 me-2" />
                            {ar ? "إعادة تسمية" : "Rename"}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="text-destructive"
                            onClick={() => {
                              if (confirm(ar ? "هل تريد حذف هذا المشروع؟" : "Delete this project?")) {
                                deleteMutation.mutate(p.id);
                              }
                            }}
                            data-testid={`button-delete-${p.id}`}
                          >
                            <Trash2 className="w-4 h-4 me-2" />
                            {ar ? "حذف" : "Delete"}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                    {p.description && (
                      <p className="text-sm text-muted-foreground line-clamp-2 mb-3">{p.description}</p>
                    )}
                    <div className="flex items-center justify-between">
                      <Badge variant={p.isRunning ? "default" : "secondary"} className="text-xs">
                        {p.isRunning ? (
                          <><Play className="w-3 h-3 me-1" /> {ar ? "يعمل" : "Running"}</>
                        ) : (
                          <><Square className="w-3 h-3 me-1" /> {ar ? "متوقف" : "Stopped"}</>
                        )}
                      </Badge>
                      {p.updatedAt && (
                        <span className="text-xs text-muted-foreground">
                          {new Date(p.updatedAt).toLocaleDateString(ar ? "ar-SA" : "en-US")}
                        </span>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      <Dialog open={!!renameDialog} onOpenChange={(open) => { if (!open) setRenameDialog(null); }}>
        <DialogContent dir={ar ? "rtl" : "ltr"}>
          <DialogHeader>
            <DialogTitle>{ar ? "إعادة تسمية المشروع" : "Rename Project"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <Input
              value={renameName}
              onChange={(e) => setRenameName(e.target.value)}
              data-testid="input-rename-project"
            />
            <Button
              className="w-full"
              onClick={() => {
                if (renameDialog && renameName.trim()) {
                  renameMutation.mutate({ id: renameDialog.id, name: renameName.trim() });
                }
              }}
              disabled={!renameName.trim() || renameMutation.isPending}
              data-testid="button-rename-submit"
            >
              {renameMutation.isPending && <Loader2 className="w-4 h-4 me-2 animate-spin" />}
              {ar ? "حفظ" : "Save"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
