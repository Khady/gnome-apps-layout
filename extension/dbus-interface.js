export const APPS_LAYOUT_DBUS_NAME = "com.louisroche.AppsLayout";
export const APPS_LAYOUT_DBUS_PATH = "/com/louisroche/AppsLayout";
export const APPS_LAYOUT_DBUS_INTERFACE = `
<node>
  <interface name="com.louisroche.AppsLayout">
    <method name="Capture">
      <arg type="s" direction="in" name="path" />
      <arg type="b" direction="out" name="success" />
    </method>
    <method name="Restore">
      <arg type="s" direction="in" name="path" />
      <arg type="b" direction="out" name="success" />
    </method>
  </interface>
</node>`;
