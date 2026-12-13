import { Card, PageHeader } from '@/components/ui/card';

export function ComingSoon({ title, phase }: { title: string; phase: string }) {
  return (
    <div>
      <PageHeader title={title} />
      <Card>
        <p className="text-muted">This section is being built ({phase}).</p>
      </Card>
    </div>
  );
}
