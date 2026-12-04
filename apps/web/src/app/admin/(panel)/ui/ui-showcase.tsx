'use client';

import { useState } from 'react';

import {
  Badge,
  Button,
  ButtonLink,
  Checkbox,
  Code,
  ConfirmDialog,
  DescriptionList,
  Dialog,
  DialogActions,
  DialogHeader,
  Field,
  FieldRow,
  Fieldset,
  Inline,
  Input,
  List,
  Menu,
  MenuItem,
  Notice,
  PageHeader,
  Panel,
  Radio,
  RadioGroup,
  RowList,
  RowListItem,
  Section,
  Segmented,
  Select,
  SortableList,
  Stack,
  StickyActions,
  Tabs,
  Text,
  Textarea,
  useToast,
} from '@/components/admin/ui';

import styles from './ui-showcase.module.scss';

const COLOR_TOKENS = [
  'text',
  'muted',
  'border',
  'surface',
  'bg',
  'primary',
  'danger',
  'success',
  'warning-bg',
  'warning-border',
  'attention',
] as const;
const SPACE_TOKENS = [1, 2, 3, 4, 5, 6, 8, 12] as const;
const TYPE_TOKENS = ['xs', 'sm', 'md', 'base', 'title', 'lg', 'xl', '2xl', '3xl'] as const;

export function UiShowcase() {
  const [tab, setTab] = useState<'one' | 'two' | 'three'>('one');
  const [view, setView] = useState<'day' | 'week' | 'month'>('day');
  const [dialog, setDialog] = useState<'center' | 'end' | 'start' | 'confirm' | null>(null);
  const [rows, setRows] = useState([
    { id: 'a', name: 'Manicure' },
    { id: 'b', name: 'Pedicure' },
    { id: 'c', name: 'Haircut' },
  ]);
  const [toast, showToast] = useToast();

  return (
    <Stack gap="lg">
      <PageHeader title="UI kit" actions={<Badge>dev only</Badge>} />
      <Text tone="muted">
        Every admin screen is built from these components and tokens (components/admin/ui). Screens
        add layout CSS only.
      </Text>

      <Panel title="Tokens">
        <Section title="Colour">
          <div className={styles.swatches}>
            {COLOR_TOKENS.map((name) => (
              <div key={name} className={styles.swatch}>
                <span
                  className={styles.chip}
                  style={{ background: `var(--color-${name})` }}
                  aria-hidden="true"
                />
                <code>--color-{name}</code>
              </div>
            ))}
          </div>
        </Section>
        <Section title="Spacing (4px grid)">
          <Stack gap="sm">
            {SPACE_TOKENS.map((n) => (
              <div key={n} className={styles.spaceRow}>
                <code>--space-{n}</code>
                <span className={styles.bar} style={{ width: `var(--space-${n})` }} />
              </div>
            ))}
          </Stack>
        </Section>
        <Section title="Type scale">
          <Stack gap="sm">
            {TYPE_TOKENS.map((n) => (
              <span key={n} style={{ fontSize: `var(--font-size-${n})` }}>
                <code>--font-size-{n}</code> Zarezerwuj wizytę
              </span>
            ))}
          </Stack>
        </Section>
      </Panel>

      <Panel title="Button">
        <Inline>
          <Button variant="primary">Primary</Button>
          <Button>Secondary</Button>
          <Button variant="danger">Danger</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="link">Link</Button>
          <Button variant="danger-link">Danger link</Button>
        </Inline>
        <Inline>
          <Button variant="primary" disabled>
            Disabled
          </Button>
          <Button size="sm">Small</Button>
          <Button icon aria-label="Close">
            ×
          </Button>
          <Button size="sm" icon aria-label="Move up">
            ↑
          </Button>
          <ButtonLink href="/admin/ui">Link as button</ButtonLink>
        </Inline>
        <Button variant="primary" block>
          Block
        </Button>
      </Panel>

      <Panel title="Form controls">
        <Field label="Name" hint="As the client gives it.">
          <Input placeholder="Anna Kowalska" />
        </Field>
        <Field label="Email" error="Enter a valid email address.">
          <Input type="email" defaultValue="anna@" />
        </Field>
        <FieldRow>
          <Field label="Postal code">
            <Input defaultValue="30-001" />
          </Field>
          <Field label="City">
            <Input defaultValue="Kraków" />
          </Field>
        </FieldRow>
        <Field label="Language">
          <Select defaultValue="pl">
            <option value="pl">Polski</option>
            <option value="en">English</option>
          </Select>
        </Field>
        <Field label="Comment">
          <Textarea rows={3} />
        </Field>
        <Field label="Disabled">
          <Input disabled defaultValue="Europe/Warsaw" />
        </Field>
        <Checkbox label="Visible on the site" hint="Hidden services can still be booked by you." />
        <Checkbox compact label="Show cancelled" />
        <RadioGroup label="Price">
          <Radio name="price" label="Fixed" defaultChecked />
          <Radio name="price" label="From" />
          <Radio name="price" label="On request" />
        </RadioGroup>
      </Panel>

      <Fieldset legend="Fieldset (a group of fields in a form)">
        <Field label="Phone">
          <Input type="tel" />
        </Field>
      </Fieldset>

      <Panel title="Navigation and choice">
        <Tabs
          label="Tabs"
          current={tab}
          onSelect={setTab}
          items={[
            { key: 'one', label: 'Services (12)' },
            { key: 'two', label: 'Categories (3)' },
            { key: 'three', label: 'Archive (1)' },
          ]}
        />
        <Segmented
          label="View"
          value={view}
          onChange={setView}
          items={[
            { key: 'day', label: 'Day' },
            { key: 'week', label: 'Week' },
            { key: 'month', label: 'Month' },
          ]}
        />
        <Inline>
          <Menu label="More actions">
            <MenuItem>Rename</MenuItem>
            <MenuItem danger>Delete</MenuItem>
          </Menu>
          <Menu variant="button" trigger="admin@salon.pl ▾">
            <MenuItem>Log out</MenuItem>
          </Menu>
        </Inline>
      </Panel>

      <Panel title="Feedback">
        <Inline>
          <Badge>Hidden</Badge>
          <Badge tone="danger">Blocked</Badge>
          <Badge color="#2f6fde">Confirmed</Badge>
        </Inline>
        <Notice>This time is outside working hours.</Notice>
        <Notice tone="neutral">Did not come twice without cancelling.</Notice>
        <Text tone="muted">Muted text</Text>
        <Text tone="danger">Error text</Text>
        <Text tone="success" size="sm">
          Saved.
        </Text>
        <Text size="sm">
          Inline code <Code>7kq2m-9xw4d</Code>
        </Text>
        <Code block>JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP</Code>
        <div>
          <Button onClick={() => showToast('The booking was moved back: the time is taken.')}>
            Show toast
          </Button>
        </div>
      </Panel>

      <Panel title="Dialogs">
        <Inline>
          <Button onClick={() => setDialog('center')}>Form dialog</Button>
          <Button onClick={() => setDialog('end')}>Side sheet</Button>
          <Button onClick={() => setDialog('start')}>Menu panel</Button>
          <Button onClick={() => setDialog('confirm')}>Confirm</Button>
        </Inline>
      </Panel>

      <Panel title="Data display">
        <DescriptionList
          columns={3}
          items={[
            { label: 'Phone', value: '+48 600 100 200' },
            { label: 'Email', value: 'anna@example.com' },
            { label: 'Client since', value: '2 Dec 2026' },
          ]}
        />
        <DescriptionList
          variant="inline"
          items={[
            { label: 'Timezone', value: 'Europe/Warsaw' },
            { label: 'Currency', value: 'PLN' },
          ]}
        />
        <List>
          <li className={styles.listRow}>Bordered list row</li>
          <li className={styles.listRow}>Another row</li>
        </List>
        <RowList>
          <RowListItem>Row card</RowListItem>
          <RowListItem>Row card</RowListItem>
        </RowList>
        <SortableList
          items={rows}
          onReorder={(ids) => setRows(ids.map((id) => rows.find((r) => r.id === id)!))}
          itemLabel={(r) => r.name}
          renderItem={(r) => r.name}
        />
      </Panel>

      <StickyActions
        status={
          <Text tone="muted" size="sm">
            Sticky save bar
          </Text>
        }
      >
        <Button variant="primary">Save</Button>
      </StickyActions>

      <Dialog
        open={dialog === 'center'}
        onClose={() => setDialog(null)}
        form={{
          onSubmit: (e) => {
            e.preventDefault();
            setDialog(null);
          },
        }}
      >
        <DialogHeader title="New time block" />
        <Field label="Comment">
          <Textarea rows={2} />
        </Field>
        <DialogActions start={<Button variant="danger-link">Delete</Button>}>
          <Button onClick={() => setDialog(null)}>Cancel</Button>
          <Button type="submit" variant="primary">
            Save
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={dialog === 'end'}
        onClose={() => setDialog(null)}
        placement="end"
        closeOnBackdrop
      >
        <DialogHeader title="Booking" onClose={() => setDialog(null)} closeLabel="Close" />
        <Text>Full screen on the phone, a side panel from 768px.</Text>
      </Dialog>
      <Dialog
        open={dialog === 'start'}
        onClose={() => setDialog(null)}
        placement="start"
        closeOnBackdrop
        aria-label="Menu"
      >
        <div className={styles.drawerContent}>
          <Text>Slides in from the left.</Text>
        </div>
      </Dialog>
      <ConfirmDialog
        open={dialog === 'confirm'}
        title="Delete category?"
        message="Its 3 services move to “No category”."
        onCancel={() => setDialog(null)}
        onConfirm={() => setDialog(null)}
      />
      {toast}
    </Stack>
  );
}
