local schemas = {
  ["https://json.schemastore.org/kustomization.json"] = "kustomization.{yml,yaml}",
  ["https://spec.openapis.org/oas/3.1/schema/2022-10-07"] = "openapi.{yml,yaml}",
}
local has_extra, extra = pcall(require, "kaleb.yaml_schemas")
if has_extra then
  schemas = vim.tbl_extend("force", schemas, extra)
end

return {
  settings = {
    yaml = {
      hover = true,
      validate = true,
      -- disable the schema store
      schemaStore = {
        enable = false,
        url = "",
      },
      -- manually select schemas
      schemas = schemas,
      format = {
        enable = false,
      },
    },
  },
}
