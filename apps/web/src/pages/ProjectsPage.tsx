import { FolderGit2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function ProjectsPage() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Projects</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Connected GitHub repositories, active commit SHAs, and live subdomain URLs.
          </p>
        </div>
        <Button disabled title="Enabled in DX-005.4">
          <Plus className="h-4 w-4" />
          Connect Repository
        </Button>
      </div>

      <Card className="border-dashed">
        <CardHeader className="items-center text-center py-12">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-border bg-muted">
            <FolderGit2 className="h-5 w-5 text-muted-foreground" />
          </div>
          <CardTitle className="text-base">No projects loaded yet</CardTitle>
          <CardDescription className="max-w-md">
            This foundation page is ready for authenticated project queries (`GET /api/projects`) in ticket DX-005.3 &amp; DX-005.4.
          </CardDescription>
        </CardHeader>
        <CardContent />
      </Card>
    </div>
  );
}
