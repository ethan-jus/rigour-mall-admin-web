import { clearToast } from './toast.ts'

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

function isField(target: EventTarget | null): target is Field {
  return target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement
}

let nextId = 0
function showRequired(field: Field) {
  if (field.nextElementSibling?.classList.contains('field-feedback')) return
  const note = document.createElement('small')
  note.className = 'field-feedback'
  note.id = 'required-error-' + ++nextId
  note.setAttribute('role', 'alert')
  note.textContent = field instanceof HTMLSelectElement ? '请选择此项' : '此项必填'
  field.setAttribute('aria-invalid', 'true')
  field.setAttribute('aria-errormessage', note.id)
  field.after(note)
}

export function clearRequired(field: EventTarget | null) {
  if (!isField(field)) return
  const note = field.nextElementSibling
  if (!note?.id.startsWith('required-error-') || note.id !== field.getAttribute('aria-errormessage')) return
  note.remove()
  field.removeAttribute('aria-invalid')
  field.removeAttribute('aria-errormessage')
}

// 部分弹窗通过页脚按钮提交，和原生表单共用必填校验。
export function validateRequired(container: HTMLFormElement | HTMLFieldSetElement) {
  const fields = Array.from(container.elements).filter(isField)
  const invalid = fields.find(field => field.willValidate && field.validity.customError)
  if (invalid) {
    invalid.reportValidity()
    return false
  }
  const missing = fields.filter(field => {
    if (!field.required || !field.willValidate) return false
    const text = field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && ['text', 'search', 'tel', 'email'].includes(field.type))
    return field.validity.valueMissing || (text && !field.value.trim())
  })
  if (!missing.length) return true
  clearToast()
  missing.forEach(showRequired)
  missing[0].focus()
  return false
}

// invalid 不冒泡。捕获阶段也能处理 Teleport 弹窗和通过 form 属性关联的表格输入框。
export function installFieldValidation() {
  document.addEventListener('invalid', event => {
    const field = event.target
    if (!isField(field) || !field.validity.valueMissing) return
    event.preventDefault()
    clearToast()
    showRequired(field)
    if (field.form && Array.from(field.form.elements).find(el => el.matches(':invalid') && isField(el)) === field) field.focus()
  }, true)
  document.addEventListener('submit', event => {
    if (event.target instanceof HTMLFormElement && !validateRequired(event.target)) {
      event.preventDefault()
      event.stopPropagation()
    }
  }, true)
  document.addEventListener('input', event => clearRequired(event.target), true)
  document.addEventListener('change', event => clearRequired(event.target), true)
  document.addEventListener('reset', event => {
    if (event.target instanceof HTMLFormElement) {
      Array.from(event.target.elements).forEach(clearRequired)
    }
  }, true)
}
