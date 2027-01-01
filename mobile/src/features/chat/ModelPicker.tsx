import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { StyleSheet, View } from "react-native"
import { query } from "../../api/client"
import { keys } from "../../api/connection"
import type { Capabilities } from "../../api/generated/contract"
import { useSession } from "../../app/context"
import { Banner, Button, Choice, Section, Sheet, Skeleton, space, Txt, useFeedback } from "../../ui"
import { describe } from "../../api/errors"

export type ModelChoice = { provider: string; model: string; effort?: string }

export function useCatalog(projectId: string | undefined) {
  const session = useSession()
  return useQuery<Capabilities>({
    queryKey: keys.project(session.host.hostId, projectId ?? "none", "catalog"),
    enabled: !!projectId,
    queryFn: ({ signal }) =>
      session.client.get("Capabilities", query("/capabilities", { project: projectId }), signal),
  })
}

export function useModelName(projectId: string | undefined, id: string | undefined) {
  const catalog = useCatalog(id ? projectId : undefined)
  if (!id) return undefined
  const models = catalog.data?.providers.flatMap(provider => provider.models) ?? []
  return models.find(model => model.id === id)?.name ?? id.replace(/^[a-z]+:/, "")
}

export function validChoice(
  catalog: Capabilities | undefined,
  choice: ModelChoice | null,
): ModelChoice | null {
  const provider = catalog?.providers.find(item => item.id === choice?.provider && item.ready)
  const model = provider?.models.find(item => item.id === choice?.model)
  if (!provider || !model || !choice) return null
  const effort = choice.effort && model.efforts.includes(choice.effort) ? choice.effort : undefined
  return { provider: provider.id, model: model.id, ...(effort ? { effort } : {}) }
}

export function firstChoice(catalog: Capabilities | undefined): ModelChoice | null {
  const provider = catalog?.providers.find(item => item.ready && item.models.length)
  const model = provider?.models[0]
  return provider && model ? { provider: provider.id, model: model.id } : null
}

export function choiceLabel(catalog: Capabilities | undefined, choice: ModelChoice | null) {
  const provider = catalog?.providers.find(item => item.id === choice?.provider)
  const model = provider?.models.find(item => item.id === choice?.model)
  if (!provider || !model) return "Choose a model"
  return [provider.label, model.name, choice?.effort].filter(Boolean).join(" · ")
}

export function ModelPicker({
  open,
  projectId,
  value,
  only,
  onClose,
  onPick,
}: {
  open: boolean
  projectId: string
  value: ModelChoice | null
  only?: string
  onClose: () => void
  onPick: (choice: ModelChoice) => void
}) {
  const catalog = useCatalog(open ? projectId : undefined)
  const [draft, setDraft] = useState<ModelChoice | null>(null)
  const feedback = useFeedback()
  const choice = draft ?? value
  const close = () => {
    setDraft(null)
    onClose()
  }
  const providers = catalog.data?.providers.filter(item => !only || item.id === only) ?? []
  const provider = providers.find(item => item.id === choice?.provider)
  const model = provider?.models.find(item => item.id === choice?.model)
  const valid = validChoice(catalog.data, choice)
  return (
    <Sheet
      open={open}
      onClose={close}
      title="Agent and model"
      footer={
        <Button
          label="Use this model"
          kind="primary"
          disabled={!valid}
          onPress={() => {
            if (!valid) return
            feedback.select()
            onPick(valid)
            close()
          }}
        />
      }
    >
      {catalog.isError ? (
        <Banner
          tone="danger"
          title={describe(catalog.error)}
          action="Retry"
          onAction={() => void catalog.refetch()}
        />
      ) : !catalog.data ? (
        <Skeleton />
      ) : (
        <View style={styles.stack}>
          <Section title="Agent">
            <Choice
              label="Agent"
              value={choice?.provider ?? ""}
              options={providers.map(item => ({
                value: item.id,
                label: item.label,
                detail: item.ready ? undefined : item.reason ?? "Not ready on your computer",
                disabled: !item.ready,
              }))}
              onChange={id => {
                const first = providers.find(item => item.id === id)?.models[0]
                if (first) setDraft({ provider: id, model: first.id })
              }}
            />
          </Section>
          {provider ? (
            <Section title="Model">
              <Choice
                label="Model"
                value={choice?.model ?? ""}
                options={provider.models.map(item => ({ value: item.id, label: item.name }))}
                onChange={id => setDraft({ provider: provider.id, model: id })}
              />
            </Section>
          ) : null}
          {provider && model?.efforts.length ? (
            <Section title="Effort">
              <Choice
                label="Effort"
                value={choice?.effort ?? ""}
                options={[
                  { value: "", label: "Default" },
                  ...model.efforts.map(effort => ({
                    value: effort,
                    label: effort.charAt(0).toUpperCase() + effort.slice(1),
                  })),
                ]}
                onChange={effort =>
                  setDraft({ provider: provider.id, model: model.id, ...(effort ? { effort } : {}) })
                }
              />
            </Section>
          ) : null}
          {only ? (
            <Txt as="caption" tone="muted" style={styles.note}>
              This chat stays with its agent. Start a new chat to use another one.
            </Txt>
          ) : null}
        </View>
      )}
    </Sheet>
  )
}

const styles = StyleSheet.create({ stack: { gap: space.sm }, note: { paddingHorizontal: space.lg } })
