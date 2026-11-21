import React, { useState } from "react";
import {
  Combobox,
  InputBase,
  Group,
  ScrollArea,
  useCombobox,
} from "@mantine/core";
import { projectColorShade } from "./domain";

function ColorDot({ color }) {
  const shade = projectColorShade(color).replace(".", "-");
  return (
    <span
      className="project-dot"
      aria-hidden="true"
      style={{ background: `var(--mantine-color-${shade})` }}
    />
  );
}

export function ProjectSelect({
  projects,
  value,
  onChange,
  onCreate,
  disabled,
  withLabel = false,
}) {
  const [search, setSearch] = useState("");
  const combobox = useCombobox({
    onDropdownClose: () => combobox.resetSelectedOption(),
  });
  const query = search.trim();
  const exact = projects.some(
    (project) => project.value.toLowerCase() === query.toLowerCase(),
  );
  const selected = projects.find((project) => project.value === value);
  const open = () => {
    setSearch(value || "");
    combobox.openDropdown();
  };
  return (
    <Combobox
      store={combobox}
      size="xs"
      withinPortal={!withLabel}
      onOptionSubmit={(option) => {
        const next =
          option === "$create"
            ? onCreate(query)
            : projects[Number(option)].value;
        if (next) {
          onChange(next);
          setSearch(next);
        }
        combobox.closeDropdown();
      }}
    >
      <Combobox.Target withExpandedAttribute>
        <InputBase
          aria-label="Project (optional)"
          label={withLabel ? "Project (optional)" : undefined}
          placeholder="Project (optional)"
          size="xs"
          className="project-select"
          disabled={disabled}
          maxLength={80}
          value={combobox.dropdownOpened ? search : value || ""}
          leftSection={
            selected ? <ColorDot color={selected.color} /> : undefined
          }
          rightSection={
            value ? (
              <Combobox.ClearButton
                aria-label="Clear project"
                aria-hidden={false}
                tabIndex={0}
                onClear={() => {
                  onChange(null);
                  setSearch("");
                  combobox.closeDropdown();
                }}
              />
            ) : (
              <Combobox.Chevron />
            )
          }
          rightSectionPointerEvents={value ? "all" : "none"}
          onFocus={open}
          onClick={() => combobox.openDropdown()}
          onBlur={() => combobox.closeDropdown()}
          onChange={(event) => {
            setSearch(event.currentTarget.value);
            combobox.openDropdown();
            combobox.updateSelectedOptionIndex();
          }}
        />
      </Combobox.Target>
      <Combobox.Dropdown>
        <ScrollArea.Autosize mah={200} type="auto" scrollbarSize={4}>
          <Combobox.Options>
            {projects.map(
              (project, index) =>
                (exact ||
                  project.value
                    .toLowerCase()
                    .includes(query.toLowerCase())) && (
                  <Combobox.Option
                    value={String(index)}
                    key={project.value}
                    active={project.value === value}
                  >
                    <Group gap="xs" wrap="nowrap">
                      <ColorDot color={project.color} />
                      <span className="project-option-text">
                        {project.value}
                      </span>
                    </Group>
                  </Combobox.Option>
                ),
            )}
            {query && !exact && (
              <Combobox.Option value="$create">
                + Create “{query}”
              </Combobox.Option>
            )}
            {!projects.length && !query && (
              <Combobox.Empty>Type to create a project</Combobox.Empty>
            )}
          </Combobox.Options>
        </ScrollArea.Autosize>
      </Combobox.Dropdown>
    </Combobox>
  );
}
