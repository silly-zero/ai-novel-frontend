<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import TopNav from '@/components/TopNav.vue'
import {
  createCodexCharacter,
  createCodexRelationship,
  createCodexWorldSetting,
  deleteCodexMemory,
  deleteCodexRelationship,
  getCodex,
  patchCodexCharacter,
  patchCodexMemory,
  patchCodexRelationship,
  patchCodexWorldSetting,
  type CodexCharacter,
  type CodexMemory,
  type CodexRelationship,
  type CodexWorldSetting,
} from '@/utils/api'
import { confirmAction } from '@/utils/confirm'

const route = useRoute()
const novelId = ref(String(route.params.novelId ?? ''))

const characters = ref<CodexCharacter[]>([])
const relationships = ref<CodexRelationship[]>([])
const worldSettings = ref<CodexWorldSetting[]>([])
const memories = ref<CodexMemory[]>([])
const isLoading = ref(false)
const errorMessage = ref<string | null>(null)
const statusMessage = ref<string | null>(null)
const savingKey = ref<string | null>(null)
const activeTab = ref<'characters' | 'relationships' | 'world' | 'memories'>('characters')
const showCreateCharacter = ref(false)
const newCharacter = ref({ name: '', gender: '', age: 0, appearance: '', personality: '', background: '', current_status: '' })
const showCreateWorld = ref(false)
const newWorld = ref({ category: '', name: '', description: '', current_state: '' })
const showCreateRelationship = ref(false)
const newRelationship = ref({ source_id: '', target_id: '', relation_type: '', description: '' })

const PAGE_SIZE = 10
const page = ref(1)

function switchTab(key: typeof activeTab.value) {
  activeTab.value = key
  page.value = 1
}

const activeCount = computed(() => {
  switch (activeTab.value) {
    case 'characters': return characters.value.length
    case 'relationships': return relationships.value.length
    case 'world': return worldSettings.value.length
    case 'memories': return memories.value.length
    default: return 0
  }
})

const totalPages = computed(() => Math.max(1, Math.ceil(activeCount.value / PAGE_SIZE)))

const currentPage = computed(() => Math.min(page.value, totalPages.value))

function paginate<T>(items: T[]): T[] {
  const start = (currentPage.value - 1) * PAGE_SIZE
  return items.slice(start, start + PAGE_SIZE)
}

const pagedCharacters = computed(() => paginate(characters.value))
const pagedRelationships = computed(() => paginate(relationships.value))
const pagedWorldSettings = computed(() => paginate(worldSettings.value))
const pagedMemories = computed(() => paginate(memories.value))

function goToPage(next: number) {
  page.value = Math.min(Math.max(1, next), totalPages.value)
}

const pageInput = ref<string | number>('')

function submitPageJump() {
  const value = pageInput.value
  const raw = typeof value === 'string' ? value.trim() : value
  if (raw === '' || raw === null || raw === undefined) return
  const target = Number(raw)
  if (!Number.isFinite(target)) return
  goToPage(Math.trunc(target))
  pageInput.value = ''
}

const tabs = computed(() => [
  { key: 'characters' as const, label: '角色卡', count: characters.value.length },
  { key: 'relationships' as const, label: '角色关系', count: relationships.value.length },
  { key: 'world' as const, label: '世界观设定', count: worldSettings.value.length },
  { key: 'memories' as const, label: '前情记忆', count: memories.value.length },
])

const foreshadows = computed(() => memories.value.filter(m => m.type === 'foreshadow'))
const openForeshadowCount = computed(() => foreshadows.value.filter(m => m.foreshadow_status !== 'resolved').length)

const abort = new AbortController()

const memoryTypeLabels: Record<string, string> = {
  plot_summary: '摘要',
  event: '事件',
  character: '角色',
  relationship: '关系',
  world: '设定',
  foreshadow: '伏笔',
}

function memoryTypeLabel(type?: string): string {
  if (!type) return ''
  return memoryTypeLabels[type] ?? type
}

async function refresh() {
  isLoading.value = true
  errorMessage.value = null
  try {
    const res = await getCodex(novelId.value, abort.signal)
    characters.value = res.characters
    relationships.value = res.relationships
    worldSettings.value = res.world_settings
    memories.value = res.memories
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '加载设定集失败'
  } finally {
    isLoading.value = false
  }
}

function setStatus(message: string | null) {
  statusMessage.value = message
  if (message) {
    window.setTimeout(() => {
      if (statusMessage.value === message) statusMessage.value = null
    }, 3000)
  }
}

async function saveCharacter(character: CodexCharacter) {
  if (savingKey.value) return
  savingKey.value = `character-${character.id}`
  errorMessage.value = null
  try {
    const res = await patchCodexCharacter(novelId.value, character.id, {
      name: character.name,
      gender: character.gender,
      age: character.age,
      appearance: character.appearance,
      personality: character.personality,
      background: character.background,
      current_status: character.current_status,
    })
    replaceById(characters.value, res.item)
    setStatus(`角色「${res.item.name}」已保存`)
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '保存角色失败'
  } finally {
    savingKey.value = null
  }
}

async function saveWorldSetting(setting: CodexWorldSetting) {
  if (savingKey.value) return
  savingKey.value = `world-${setting.id}`
  errorMessage.value = null
  try {
    const res = await patchCodexWorldSetting(novelId.value, setting.id, {
      category: setting.category,
      name: setting.name,
      description: setting.description,
      current_state: setting.current_state,
    })
    replaceById(worldSettings.value, res.item)
    setStatus(`设定「${res.item.name}」已保存`)
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '保存世界观失败'
  } finally {
    savingKey.value = null
  }
}

async function saveRelationship(relationship: CodexRelationship) {
  if (savingKey.value) return
  savingKey.value = `relationship-${relationship.id}`
  errorMessage.value = null
  try {
    const res = await patchCodexRelationship(novelId.value, relationship.id, { description: relationship.description })
    replaceById(relationships.value, res.item)
    setStatus('关系已保存')
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '保存关系失败'
  } finally {
    savingKey.value = null
  }
}

async function removeRelationship(relationship: CodexRelationship) {
  if (savingKey.value) return
  const ok = await confirmAction({
    title: '删除关系',
    message: `确认删除「${relationship.source_name} --(${relationship.relation_type})--> ${relationship.target_name}」？`,
    detail: '删除后该关系不再进入后续章节的生成上下文。',
    tone: 'danger',
  })
  if (!ok) return
  savingKey.value = `relationship-${relationship.id}`
  errorMessage.value = null
  try {
    await deleteCodexRelationship(novelId.value, relationship.id)
    relationships.value = relationships.value.filter(item => item.id !== relationship.id)
    setStatus('关系已删除')
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '删除关系失败'
  } finally {
    savingKey.value = null
  }
}

async function removeMemory(memory: CodexMemory) {
  if (savingKey.value) return
  const ok = await confirmAction({
    title: '删除记忆',
    message: '确认删除这条前情记忆？',
    detail: memory.content.slice(0, 80) + (memory.content.length > 80 ? '…' : ''),
    tone: 'danger',
  })
  if (!ok) return
  savingKey.value = `memory-${memory.id}`
  errorMessage.value = null
  try {
    await deleteCodexMemory(novelId.value, memory.id)
    memories.value = memories.value.filter(item => item.id !== memory.id)
    setStatus('记忆已删除')
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '删除记忆失败'
  } finally {
    savingKey.value = null
  }
}

async function addCharacter() {
  if (savingKey.value) return
  const name = newCharacter.value.name.trim()
  if (!name) {
    errorMessage.value = '角色姓名不能为空'
    return
  }
  savingKey.value = 'create-character'
  errorMessage.value = null
  try {
    const res = await createCodexCharacter(novelId.value, {
      name,
      gender: newCharacter.value.gender.trim(),
      age: Number(newCharacter.value.age) || 0,
      appearance: newCharacter.value.appearance.trim(),
      personality: newCharacter.value.personality.trim(),
      background: newCharacter.value.background.trim(),
      current_status: newCharacter.value.current_status.trim(),
    })
    characters.value = [...characters.value, res.item]
    newCharacter.value = { name: '', gender: '', age: 0, appearance: '', personality: '', background: '', current_status: '' }
    showCreateCharacter.value = false
    setStatus(`角色「${res.item.name}」已新增`)
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '新增角色失败'
  } finally {
    savingKey.value = null
  }
}

async function addWorldSetting() {
  if (savingKey.value) return
  const name = newWorld.value.name.trim()
  if (!name) {
    errorMessage.value = '设定名称不能为空'
    return
  }
  savingKey.value = 'create-world'
  errorMessage.value = null
  try {
    const res = await createCodexWorldSetting(novelId.value, {
      name,
      category: newWorld.value.category.trim() || undefined,
      description: newWorld.value.description.trim(),
      current_state: newWorld.value.current_state.trim(),
    })
    worldSettings.value = [...worldSettings.value, res.item]
    newWorld.value = { category: '', name: '', description: '', current_state: '' }
    showCreateWorld.value = false
    setStatus(`设定「${res.item.name}」已新增`)
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '新增世界观失败'
  } finally {
    savingKey.value = null
  }
}

async function addRelationship() {
  if (savingKey.value) return
  const sourceId = Number(newRelationship.value.source_id)
  const targetId = Number(newRelationship.value.target_id)
  const relationType = newRelationship.value.relation_type.trim()
  if (!sourceId || !targetId || !relationType) {
    errorMessage.value = '请选择两个角色并填写关系类型'
    return
  }
  savingKey.value = 'create-relationship'
  errorMessage.value = null
  try {
    const res = await createCodexRelationship(novelId.value, {
      source_character_id: sourceId,
      target_character_id: targetId,
      relation_type: relationType,
      description: newRelationship.value.description.trim(),
    })
    relationships.value = [...relationships.value, res.item]
    newRelationship.value = { source_id: '', target_id: '', relation_type: '', description: '' }
    showCreateRelationship.value = false
    setStatus('关系已新增')
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '新增关系失败'
  } finally {
    savingKey.value = null
  }
}

async function toggleForeshadowResolved(memory: CodexMemory) {
  if (savingKey.value) return
  const next = memory.foreshadow_status === 'resolved' ? 'open' : 'resolved'
  savingKey.value = `memory-status-${memory.id}`
  errorMessage.value = null
  try {
    const res = await patchCodexMemory(novelId.value, memory.id, { foreshadow_status: next })
    replaceById(memories.value, { ...memory, foreshadow_status: res.item.foreshadow_status })
    setStatus(next === 'resolved' ? '伏笔已标记为已回收' : '伏笔已重新打开')
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '更新伏笔状态失败'
  } finally {
    savingKey.value = null
  }
}

function replaceById<T extends { id: string }>(items: T[], updated: T) {
  const index = items.findIndex(item => item.id === updated.id)
  if (index >= 0) items[index] = updated
}

onMounted(() => {
  void refresh()
})

onUnmounted(() => {
  abort.abort()
})
</script>

<template>
  <div class="min-h-screen bg-cream">
    <TopNav title="AI Novel Studio" />

    <div class="mx-auto max-w-6xl px-4 py-6">
      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="text-lg font-semibold text-ink">
            设定集
          </div>
          <div class="mt-1 text-xs text-muted">
            novel #{{ novelId }} · 自动维护的角色、世界观、关系与前情记忆，可手动修正
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <router-link
            class="rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line"
            :to="{ name: 'workbench', params: { novelId } }"
          >
            去工作台
          </router-link>
          <router-link
            class="rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line"
            :to="{ name: 'novel-reader', params: { novelId } }"
          >
            阅读整本
          </router-link>
          <button
            class="rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-60"
            :disabled="isLoading"
            type="button"
            @click="refresh"
          >
            {{ isLoading ? '刷新中...' : '刷新' }}
          </button>
        </div>
      </div>

      <div
        v-if="errorMessage"
        class="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-700"
      >
        {{ errorMessage }}
      </div>
      <div
        v-if="statusMessage"
        class="mb-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-700"
      >
        {{ statusMessage }}
      </div>

      <div
        v-if="isLoading"
        class="rounded-lg border border-line bg-paper p-6"
      >
        <div class="animate-pulse">
          <div class="h-5 w-48 rounded bg-cream-deep" />
          <div class="mt-3 h-3 w-80 rounded bg-cream-deep" />
        </div>
      </div>

      <div
        v-else
        class="space-y-4"
      >
        <div class="flex flex-wrap gap-2">
          <button
            v-for="tab in tabs"
            :key="tab.key"
            class="rounded-md border px-3 py-1.5 text-xs font-semibold transition"
            :class="activeTab === tab.key
              ? 'border-accent bg-accent text-ink'
              : 'border-line bg-paper text-ink-soft hover:bg-cream-deep'"
            type="button"
            @click="switchTab(tab.key)"
          >
            {{ tab.label }}（{{ tab.count }}）
          </button>
        </div>

        <section
          v-if="activeTab === 'characters'"
          class="rounded-lg border border-line bg-paper p-6"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-sm font-semibold text-ink">
              角色卡（{{ characters.length }}）
            </div>
            <button
              class="rounded-md border border-accent bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent-ink transition hover:bg-accent-soft/70 disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="savingKey !== null"
              type="button"
              @click="showCreateCharacter = !showCreateCharacter"
            >
              {{ showCreateCharacter ? '取消新增' : '新增角色' }}
            </button>
          </div>
          <div
            v-if="showCreateCharacter"
            class="mt-4 rounded-md border border-accent/50 bg-cream-deep p-4"
          >
            <div class="grid gap-3 md:grid-cols-2">
              <div>
                <div class="text-[11px] font-semibold text-ink-soft">
                  姓名
                </div>
                <input
                  v-model="newCharacter.name"
                  class="mt-1 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                  placeholder="必填"
                >
              </div>
              <div class="grid grid-cols-2 gap-3">
                <div>
                  <div class="text-[11px] font-semibold text-ink-soft">
                    性别
                  </div>
                  <input
                    v-model="newCharacter.gender"
                    class="mt-1 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                  >
                </div>
                <div>
                  <div class="text-[11px] font-semibold text-ink-soft">
                    年龄
                  </div>
                  <input
                    v-model.number="newCharacter.age"
                    type="number"
                    min="0"
                    class="mt-1 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                  >
                </div>
              </div>
            </div>
            <div class="mt-3 grid gap-3 md:grid-cols-3">
              <div>
                <div class="text-[11px] font-semibold text-ink-soft">
                  外貌
                </div>
                <textarea
                  v-model="newCharacter.appearance"
                  class="mt-1 min-h-16 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <div class="text-[11px] font-semibold text-ink-soft">
                  性格
                </div>
                <textarea
                  v-model="newCharacter.personality"
                  class="mt-1 min-h-16 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <div class="text-[11px] font-semibold text-ink-soft">
                  背景
                </div>
                <textarea
                  v-model="newCharacter.background"
                  class="mt-1 min-h-16 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                />
              </div>
            </div>
            <div class="mt-3">
              <div class="text-[11px] font-semibold text-ink-soft">
                当前状态（影响后续章节）
              </div>
              <textarea
                v-model="newCharacter.current_status"
                class="mt-1 min-h-16 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
            <div class="mt-3 flex items-center justify-end">
              <button
                class="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="savingKey !== null"
                type="button"
                @click="addCharacter"
              >
                {{ savingKey === 'create-character' ? '新增中...' : '新增角色' }}
              </button>
            </div>
          </div>
          <div
            v-if="!characters.length"
            class="mt-3 text-xs text-muted"
          >
            暂无角色。生成章节后会自动提取，也可以手动新增。
          </div>
          <div
            v-for="c in pagedCharacters"
            :key="c.id"
            class="mt-4 rounded-md border border-line bg-cream-deep p-4"
          >
            <div class="grid gap-3 md:grid-cols-2">
              <div>
                <div class="text-[11px] font-semibold text-ink-soft">
                  姓名
                </div>
                <input
                  v-model="c.name"
                  class="mt-1 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                >
              </div>
              <div class="grid grid-cols-2 gap-3">
                <div>
                  <div class="text-[11px] font-semibold text-ink-soft">
                    性别
                  </div>
                  <input
                    v-model="c.gender"
                    class="mt-1 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                  >
                </div>
                <div>
                  <div class="text-[11px] font-semibold text-ink-soft">
                    年龄
                  </div>
                  <input
                    v-model.number="c.age"
                    type="number"
                    min="0"
                    class="mt-1 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                  >
                </div>
              </div>
            </div>
            <div class="mt-3 grid gap-3 md:grid-cols-3">
              <div>
                <div class="text-[11px] font-semibold text-ink-soft">
                  外貌
                </div>
                <textarea
                  v-model="c.appearance"
                  class="mt-1 min-h-16 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <div class="text-[11px] font-semibold text-ink-soft">
                  性格
                </div>
                <textarea
                  v-model="c.personality"
                  class="mt-1 min-h-16 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <div class="text-[11px] font-semibold text-ink-soft">
                  背景
                </div>
                <textarea
                  v-model="c.background"
                  class="mt-1 min-h-16 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                />
              </div>
            </div>
            <div
              v-if="c.aliases?.length"
              class="mt-3 text-[11px] text-muted"
            >
              别称：{{ c.aliases.join('、') }}
            </div>
            <div class="mt-3">
              <div class="text-[11px] font-semibold text-ink-soft">
                当前状态（影响后续章节）
              </div>
              <textarea
                v-model="c.current_status"
                class="mt-1 min-h-16 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
            <div class="mt-3 flex items-center justify-end">
              <button
                class="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="savingKey !== null"
                type="button"
                @click="() => { void saveCharacter(c) }"
              >
                {{ savingKey === `character-${c.id}` ? '保存中...' : '保存角色' }}
              </button>
            </div>
          </div>
        </section>

        <section
          v-if="activeTab === 'relationships'"
          class="rounded-lg border border-line bg-paper p-6"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-sm font-semibold text-ink">
              角色关系（{{ relationships.length }}）
            </div>
            <button
              class="rounded-md border border-accent bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent-ink transition hover:bg-accent-soft/70 disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="savingKey !== null || characters.length < 2"
              type="button"
              @click="showCreateRelationship = !showCreateRelationship"
            >
              {{ showCreateRelationship ? '取消新增' : '新增关系' }}
            </button>
          </div>
          <div
            v-if="showCreateRelationship"
            class="mt-4 rounded-md border border-accent/50 bg-cream-deep p-4"
          >
            <div class="grid gap-3 md:grid-cols-3">
              <div>
                <div class="text-[11px] font-semibold text-ink-soft">
                  角色 A
                </div>
                <select
                  v-model="newRelationship.source_id"
                  class="mt-1 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                >
                  <option value="">
                    请选择角色
                  </option>
                  <option
                    v-for="c in characters"
                    :key="c.id"
                    :value="c.id"
                  >
                    {{ c.name }}
                  </option>
                </select>
              </div>
              <div>
                <div class="text-[11px] font-semibold text-ink-soft">
                  关系类型
                </div>
                <input
                  v-model="newRelationship.relation_type"
                  class="mt-1 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                  placeholder="如：师徒、盟友、敌人"
                >
              </div>
              <div>
                <div class="text-[11px] font-semibold text-ink-soft">
                  角色 B
                </div>
                <select
                  v-model="newRelationship.target_id"
                  class="mt-1 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                >
                  <option value="">
                    请选择角色
                  </option>
                  <option
                    v-for="c in characters"
                    :key="c.id"
                    :value="c.id"
                  >
                    {{ c.name }}
                  </option>
                </select>
              </div>
            </div>
            <div class="mt-3">
              <div class="text-[11px] font-semibold text-ink-soft">
                关系描述
              </div>
              <input
                v-model="newRelationship.description"
                class="mt-1 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                placeholder="可选"
              >
            </div>
            <div class="mt-3 flex items-center justify-end">
              <button
                class="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="savingKey !== null"
                type="button"
                @click="addRelationship"
              >
                {{ savingKey === 'create-relationship' ? '新增中...' : '新增关系' }}
              </button>
            </div>
          </div>
          <div
            v-if="!relationships.length"
            class="mt-3 text-xs text-muted"
          >
            暂无关系。
          </div>
          <div
            v-for="r in pagedRelationships"
            :key="r.id"
            class="mt-3 flex flex-wrap items-start gap-3 rounded-md border border-line bg-cream-deep p-3"
          >
            <div class="min-w-0 shrink-0 text-xs font-semibold text-ink">
              {{ r.source_name }} --({{ r.relation_type }})--> {{ r.target_name }}
            </div>
            <input
              v-model="r.description"
              class="min-w-0 flex-1 rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
              placeholder="关系描述"
            >
            <button
              class="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="savingKey !== null"
              type="button"
              @click="() => { void saveRelationship(r) }"
            >
              {{ savingKey === `relationship-${r.id}` ? '保存中...' : '保存' }}
            </button>
            <button
              class="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-xs font-semibold text-red-700 transition hover:bg-red-500/15 disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="savingKey !== null"
              type="button"
              @click="() => { void removeRelationship(r) }"
            >
              删除
            </button>
          </div>
        </section>

        <section
          v-if="activeTab === 'world'"
          class="rounded-lg border border-line bg-paper p-6"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-sm font-semibold text-ink">
              世界观设定（{{ worldSettings.length }}）
            </div>
            <button
              class="rounded-md border border-accent bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent-ink transition hover:bg-accent-soft/70 disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="savingKey !== null"
              type="button"
              @click="showCreateWorld = !showCreateWorld"
            >
              {{ showCreateWorld ? '取消新增' : '新增设定' }}
            </button>
          </div>
          <div
            v-if="showCreateWorld"
            class="mt-4 rounded-md border border-accent/50 bg-cream-deep p-4"
          >
            <div class="grid gap-3 md:grid-cols-2">
              <div>
                <div class="text-[11px] font-semibold text-ink-soft">
                  名称
                </div>
                <input
                  v-model="newWorld.name"
                  class="mt-1 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                  placeholder="必填"
                >
              </div>
              <div>
                <div class="text-[11px] font-semibold text-ink-soft">
                  分类
                </div>
                <input
                  v-model="newWorld.category"
                  class="mt-1 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                  placeholder="如：地理、势力、宝物"
                >
              </div>
            </div>
            <div class="mt-3">
              <div class="text-[11px] font-semibold text-ink-soft">
                静态说明
              </div>
              <textarea
                v-model="newWorld.description"
                class="mt-1 min-h-16 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
            <div class="mt-3">
              <div class="text-[11px] font-semibold text-ink-soft">
                当前状态（影响后续章节）
              </div>
              <textarea
                v-model="newWorld.current_state"
                class="mt-1 min-h-16 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
            <div class="mt-3 flex items-center justify-end">
              <button
                class="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="savingKey !== null"
                type="button"
                @click="addWorldSetting"
              >
                {{ savingKey === 'create-world' ? '新增中...' : '新增设定' }}
              </button>
            </div>
          </div>
          <div
            v-if="!worldSettings.length"
            class="mt-3 text-xs text-muted"
          >
            暂无世界观设定。
          </div>
          <div
            v-for="w in pagedWorldSettings"
            :key="w.id"
            class="mt-4 rounded-md border border-line bg-cream-deep p-4"
          >
            <div class="grid gap-3 md:grid-cols-2">
              <div>
                <div class="text-[11px] font-semibold text-ink-soft">
                  名称
                </div>
                <input
                  v-model="w.name"
                  class="mt-1 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                >
              </div>
              <div>
                <div class="text-[11px] font-semibold text-ink-soft">
                  分类
                </div>
                <input
                  v-model="w.category"
                  class="mt-1 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
                >
              </div>
            </div>
            <div class="mt-3">
              <div class="text-[11px] font-semibold text-ink-soft">
                静态说明
              </div>
              <textarea
                v-model="w.description"
                class="mt-1 min-h-16 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
            <div class="mt-3">
              <div class="text-[11px] font-semibold text-ink-soft">
                当前状态（影响后续章节）
              </div>
              <textarea
                v-model="w.current_state"
                class="mt-1 min-h-16 w-full rounded border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
            <div class="mt-3 flex items-center justify-end">
              <button
                class="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="savingKey !== null"
                type="button"
                @click="() => { void saveWorldSetting(w) }"
              >
                {{ savingKey === `world-${w.id}` ? '保存中...' : '保存设定' }}
              </button>
            </div>
          </div>
        </section>

        <section
          v-if="activeTab === 'memories'"
          class="rounded-lg border border-line bg-paper p-6"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-sm font-semibold text-ink">
              前情记忆（{{ memories.length }}）
            </div>
            <div
              v-if="foreshadows.length"
              class="text-xs text-muted"
            >
              伏笔 {{ foreshadows.length }} 条，其中未回收 {{ openForeshadowCount }} 条
            </div>
          </div>
          <div
            v-if="!memories.length"
            class="mt-3 text-xs text-muted"
          >
            暂无记忆。生成章节后会自动写入。
          </div>
          <div
            v-for="m in pagedMemories"
            :key="m.id"
            class="mt-3 flex items-start gap-3 rounded-md border border-line bg-cream-deep p-3"
          >
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                <span v-if="m.type">{{ memoryTypeLabel(m.type) }}</span>
                <span
                  v-if="m.type === 'foreshadow'"
                  class="rounded border px-1.5 py-0.5"
                  :class="m.foreshadow_status === 'resolved'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700'
                    : 'border-accent/50 bg-accent-soft text-accent-ink'"
                >
                  {{ m.foreshadow_status === 'resolved' ? '已回收' : '未回收' }}
                </span>
                <span v-if="m.chapter_index">第 {{ m.chapter_index }} 章</span>
                <span v-if="m.chapter_status">{{ m.chapter_status }}</span>
                <span>{{ new Date(m.created_at).toLocaleString() }}</span>
              </div>
              <div class="mt-1 break-words text-xs text-ink">
                {{ m.content }}
              </div>
            </div>
            <button
              v-if="m.type === 'foreshadow'"
              class="shrink-0 rounded-md border border-line bg-paper px-2 py-1 text-[11px] font-semibold text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="savingKey !== null"
              type="button"
              @click="() => { void toggleForeshadowResolved(m) }"
            >
              {{ savingKey === `memory-status-${m.id}` ? '更新中...' : (m.foreshadow_status === 'resolved' ? '重新打开' : '标记已回收') }}
            </button>
            <button
              class="shrink-0 rounded-md border border-red-500/40 bg-red-500/10 px-2 py-1 text-[11px] font-semibold text-red-700 transition hover:bg-red-500/15 disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="savingKey !== null"
              type="button"
              @click="() => { void removeMemory(m) }"
            >
              {{ savingKey === `memory-${m.id}` ? '删除中...' : '删除' }}
            </button>
          </div>
        </section>

        <div
          v-if="totalPages > 1"
          class="flex flex-wrap items-center justify-end gap-2"
        >
          <div class="text-xs text-muted">
            第 {{ currentPage }} / {{ totalPages }} 页 · 共 {{ activeCount }} 条
          </div>
          <form
            class="flex items-center gap-1"
            @submit.prevent="submitPageJump"
          >
            <input
              v-model="pageInput"
              class="w-16 rounded-md border border-line bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
              type="number"
              min="1"
              :max="totalPages"
              placeholder="页码"
              aria-label="跳转到页码"
            >
            <button
              class="rounded-md border border-line bg-paper px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-cream-deep"
              type="submit"
            >
              跳转
            </button>
          </form>
          <button
            class="rounded-md border border-line bg-paper px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-cream-deep disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="currentPage <= 1"
            type="button"
            @click="goToPage(currentPage - 1)"
          >
            上一页
          </button>
          <button
            class="rounded-md border border-line bg-paper px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-cream-deep disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="currentPage >= totalPages"
            type="button"
            @click="goToPage(currentPage + 1)"
          >
            下一页
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
