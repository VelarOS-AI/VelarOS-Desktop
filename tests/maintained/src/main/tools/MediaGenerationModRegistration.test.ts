import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  createImageGenerationBundledModDefinition,
  ImageGenerationSkill,
} from '../../../../../src/mods/image-generation/manifest'
import {
  createVideoGenerationBundledModDefinition,
  VideoGenerationSkill,
} from '../../../../../src/mods/video-generation/manifest'

void describe('Media Generation Mod registration', () => {
  void test('image generation owns its tool, category, network permission, and clarification skill', () => {
    const definition = createImageGenerationBundledModDefinition()
    assert.deepEqual(
      definition.manifest.contributes.tools.map(({ name }) => name),
      ['media:generate_image']
    )
    assert.deepEqual(Object.keys(definition.bindings.tools), ['media:generate_image'])
    assert.deepEqual(Object.keys(definition.bindings.skills), [ImageGenerationSkill.id])
    assert.deepEqual(definition.manifest.requiredAxes, ['tools', 'toolCategories', 'skills'])
    assert.deepEqual(definition.manifest.permissions, ['network'])
    assert.match(ImageGenerationSkill.markdown, /interaction:ask_user/u)
    assert.match(ImageGenerationSkill.markdown, /interaction:show_action_cards/u)
  })

  void test('video generation is an independent Mod with the same bounded clarification path', () => {
    const definition = createVideoGenerationBundledModDefinition()
    assert.deepEqual(
      definition.manifest.contributes.tools.map(({ name }) => name),
      ['media:generate_video']
    )
    assert.deepEqual(Object.keys(definition.bindings.tools), ['media:generate_video'])
    assert.deepEqual(Object.keys(definition.bindings.skills), [VideoGenerationSkill.id])
    assert.deepEqual(definition.manifest.requiredAxes, ['tools', 'toolCategories', 'skills'])
    assert.deepEqual(definition.manifest.permissions, ['network'])
    assert.match(VideoGenerationSkill.markdown, /interaction:ask_user/u)
    assert.match(VideoGenerationSkill.markdown, /interaction:show_action_cards/u)
  })
})
